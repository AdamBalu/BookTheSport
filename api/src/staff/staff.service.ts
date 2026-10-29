import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma, StaffRole } from '../../generated/prisma'
import { KeycloakRequiredActionEnum, KeycloakUser } from '../apis/keycloak-admin/keycloak-admin.dto'
import { KeycloakAdminService } from '../apis/keycloak-admin/keycloak-admin.service'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { StaffAccess } from '../auth/authorization/staff-access.reader'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { normalizeEmail, UserAccountService } from '../identity/user-account.service'
import { CustomLogger } from '../logging/logger.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { InviteStaffDto, StaffMemberDto, StaffQueryDto, UpdateStaffDto } from './staff.dto'
import { StaffMapper } from './staff.mapper'

type Tx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

interface InviteStaffInput {
  staff: InviteStaffDto
  /** The centre's web origin with a trailing slash: the setup e-mail's link returns there. */
  redirectUri: string
  /** The inviting user's token `sub`; their UserAccount id becomes `updatedBy`. */
  actorSubject: string
}

/** A membership row as `update` locks it (`SELECT … FOR UPDATE`). */
interface LockedMember {
  id: string
  userAccountId: string
  role: StaffRole
  deactivated: boolean
}

const PASSWORD_CREDENTIAL = 'password'
const OTP_CREDENTIAL = 'otp'

const WITH_ACCOUNT = { userAccount: true } as const

const ORDER_BY: Prisma.StaffMemberOrderByWithRelationInput[] = [
  { userAccount: { lastName: { sort: 'asc', nulls: 'last' } } },
  { userAccount: { firstName: { sort: 'asc', nulls: 'last' } } },
  { userAccount: { email: 'asc' } },
  { id: 'asc' },
]

const staffExists = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.STAFF_EXISTS,
    'This person is already active staff at this centre.',
  )

@Injectable()
export class StaffService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
    private readonly keycloak: KeycloakAdminService,
    private readonly userAccounts: UserAccountService,
    private readonly mapper: StaffMapper,
    private readonly logger: CustomLogger,
  ) {}

  /** Runs in the request transaction, so the page and the count are one snapshot. */
  async getAll(query: StaffQueryDto): Promise<{ data: StaffMemberDto[]; total: number }> {
    const where: Prisma.StaffMemberWhereInput = { deletedAt: null }
    const members = await this.txHost.tx.staffMember.findMany({
      where,
      include: WITH_ACCOUNT,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.staffMember.count({ where })
    return { data: this.mapper.mapArrayStaffMemberToDto(members), total }
  }

  /** `POST /staff` (`@ManualTenantTransaction()`): an invitation at the request's centre by its admin. */
  create(dto: InviteStaffDto, redirectUri: string): Promise<StaffMemberDto> {
    return this.invite(this.centreId(), { staff: dto, redirectUri, actorSubject: this.actors.get().subject })
  }

  /**
   * Design §6: Keycloak find-or-create + role `staff`, the membership, then the setup e-mail. No transaction is open
   * during a Keycloak call: each database step is its own `TenantDb.run`. A failed e-mail still answers the member,
   * with `invitationSentAt: null`. Reused by the platform module for a centre's first admin (PLT-1).
   */
  async invite(centreId: string, input: InviteStaffInput): Promise<StaffMemberDto> {
    const email = normalizeEmail(input.staff.email)
    // Fast path on the mirrored e-mail; the authoritative check is by subject in step 3.
    const active = await this.tenantDb.run(centreId, (tx) =>
      tx.staffMember.count({ where: { deactivatedAt: null, deletedAt: null, userAccount: { email } } }),
    )
    if (active > 0) throw staffExists()

    const found = await this.keycloak.findUserByEmail(email)
    const user: KeycloakUser = found ?? {
      id: await this.keycloak.createUser({ email, firstName: input.staff.firstName, lastName: input.staff.lastName }),
      email,
      emailVerified: false,
      firstName: input.staff.firstName,
      lastName: input.staff.lastName,
    }
    await this.keycloak.grantStaffRole(user.id)
    const credentials = found ? await this.keycloak.getCredentialTypes(user.id) : new Set<string>()

    const memberId = await this.tenantDb.run(centreId, (tx) => this.saveMember(tx, centreId, input, user))

    const sent = await this.trySendSetupEmail(user.id, this.setupActions(user, credentials), input.redirectUri)
    return this.tenantDb.run(centreId, async (tx) => {
      const where = { centreId_id: { centreId, id: memberId } }
      const member = sent
        ? await tx.staffMember.update({ where, data: { invitationSentAt: new Date() }, include: WITH_ACCOUNT })
        : await tx.staffMember.findUniqueOrThrow({ where, include: WITH_ACCOUNT })
      return this.mapper.mapStaffMemberToDto(member)
    })
  }

  /** `POST /staff/{id}/invitation` (`@ManualTenantTransaction()`): only for a member who never signed in with 2FA. */
  async resendInvitation(staffMemberId: string, redirectUri: string): Promise<void> {
    const centreId = this.centreId()
    const { subject } = this.actors.get()
    const member = await this.tenantDb.run(centreId, (tx) =>
      tx.staffMember.findUniqueOrThrow({
        where: { centreId_id: { centreId, id: staffMemberId }, deactivatedAt: null, deletedAt: null },
        include: WITH_ACCOUNT,
      }),
    )
    if (member.activatedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.STAFF_ALREADY_ACTIVE,
        'This staff member has already signed in with two factors.',
      )
    }
    const user = await this.keycloak.getUser(member.userAccount.keycloakSubject)
    const actions = this.setupActions(user, await this.keycloak.getCredentialTypes(user.id))
    if (actions.length === 0) return
    await this.keycloak.sendSetupEmail(user.id, actions, redirectUri)
    await this.tenantDb.run(centreId, async (tx) => {
      const updatedBy = await this.accountIdOf(tx, subject)
      await tx.staffMember.update({
        where: { centreId_id: { centreId, id: staffMemberId } },
        data: { invitationSentAt: new Date(), updatedBy },
      })
    })
  }

  /**
   * Runs in the request transaction. The acting admin, the target and every active centre admin are re-read with a
   * row lock (the guard's actor context is a snapshot), in id order, so two admins changing each other serialise and
   * the centre never ends up without an active admin.
   */
  async update(staffMemberId: string, dto: UpdateStaffDto): Promise<StaffMemberDto> {
    const centreId = this.centreId()
    const actor = this.actingStaff()
    const locked = await this.txHost.tx.$queryRaw<LockedMember[]>`
      SELECT id::text AS id, user_account_id::text AS "userAccountId", role::text AS role,
             deactivated_at IS NOT NULL AS deactivated
      FROM identity_staff_member
      WHERE deleted_at IS NULL
        AND (id = ${staffMemberId}::uuid OR id = ${actor.staffMemberId}::uuid
             OR (role = 'centre_admin' AND deactivated_at IS NULL))
      ORDER BY id
      FOR UPDATE`
    const where = { centreId_id: { centreId, id: staffMemberId } }
    const member = await this.txHost.tx.staffMember.findUniqueOrThrow({ where: { ...where, deletedAt: null } })
    const acting = this.checkActingAdmin(locked, actor)
    this.checkAdminChange(locked, member.id, actor.staffMemberId, dto)

    const data = this.mapper.patchStaffMemberFromDto(dto, member, { updatedBy: acting.userAccountId, now: new Date() })
    const updated = await this.txHost.tx.staffMember.update({ where, data, include: WITH_ACCOUNT })
    return this.mapper.mapStaffMemberToDto(updated)
  }

  /** Invite step 3: the UserAccount mirror, then a new membership or the reactivated one. */
  private async saveMember(tx: Tx, centreId: string, input: InviteStaffInput, user: KeycloakUser): Promise<string> {
    const userAccountId = await this.userAccounts.syncIdentity(tx, {
      subject: user.id,
      email: user.email || normalizeEmail(input.staff.email),
      firstName: user.firstName ?? input.staff.firstName,
      lastName: user.lastName ?? input.staff.lastName,
    })
    const updatedBy = await this.accountIdOf(tx, input.actorSubject)
    const existing = await tx.staffMember.findUnique({
      where: { centreId_userAccountId: { centreId, userAccountId } },
      select: { id: true, deactivatedAt: true },
    })
    if (existing?.deactivatedAt === null) throw staffExists()
    if (existing) {
      await tx.staffMember.update({
        where: { centreId_id: { centreId, id: existing.id } },
        data: this.mapper.reactivateStaffMemberFromDto(input.staff, { updatedBy }),
      })
      return existing.id
    }
    try {
      const created = await tx.staffMember.create({
        data: this.mapper.createStaffMemberFromDto(input.staff, { centreId, userAccountId, updatedBy }),
        select: { id: true },
      })
      return created.id
    } catch (err: unknown) {
      // A concurrent invitation of the same person won the unique (centre, account).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw staffExists()
      throw err
    }
  }

  /**
   * A user without a password sets one, and so does one whose e-mail was never verified (T1: whoever registered the
   * unverified account knows its password); anyone without OTP configures it; an unverified e-mail is verified.
   */
  private setupActions(user: KeycloakUser, credentials: Set<string>): KeycloakRequiredActionEnum[] {
    return [
      ...(credentials.has(PASSWORD_CREDENTIAL) && user.emailVerified
        ? []
        : [KeycloakRequiredActionEnum.UPDATE_PASSWORD]),
      ...(credentials.has(OTP_CREDENTIAL) ? [] : [KeycloakRequiredActionEnum.CONFIGURE_TOTP]),
      ...(user.emailVerified ? [] : [KeycloakRequiredActionEnum.VERIFY_EMAIL]),
    ]
  }

  /** Invite step 4: a failure is logged and answered as `invitationSentAt: null` ("Poslat znovu"). */
  private async trySendSetupEmail(
    userId: string,
    actions: KeycloakRequiredActionEnum[],
    redirectUri: string,
  ): Promise<boolean> {
    // Nothing to set up (an existing, verified account with OTP): no e-mail.
    if (actions.length === 0) return false
    try {
      await this.keycloak.sendSetupEmail(userId, actions, redirectUri)
      return true
    } catch (err: unknown) {
      this.logger.warn({
        message: 'Staff setup e-mail not sent',
        code: 'STAFF_SETUP_EMAIL_FAILED',
        reason: err instanceof Error ? err.message : String(err),
      })
      return false
    }
  }

  private checkActingAdmin(locked: LockedMember[], actor: StaffAccess): LockedMember {
    const acting = locked.find((row) => row.id === actor.staffMemberId)
    // Deactivated since the guard ran: the same answer the guard gives on the next request.
    if (!acting || acting.deactivated) throw new NotFoundException('The staff member was not found.')
    if (acting.role !== StaffRole.centre_admin) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'Your role does not allow this.')
    }
    return acting
  }

  private checkAdminChange(locked: LockedMember[], targetId: string, actorId: string, dto: UpdateStaffDto): void {
    const target = locked.find((row) => row.id === targetId)
    const activeAdmin = target?.role === StaffRole.centre_admin && !target.deactivated
    const demotes = dto.role === StaffRoleEnum.RECEPTION || dto.deactivated === true
    const otherAdmins = locked.filter(
      (row) => row.id !== targetId && row.role === StaffRole.centre_admin && !row.deactivated,
    )
    if (activeAdmin && demotes && otherAdmins.length === 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.LAST_CENTRE_ADMIN,
        'The centre must keep at least one active centre admin.',
      )
    }
    const roleChanges =
      dto.role !== undefined && target !== undefined && this.mapper.mapStaffRoleFromDto(dto.role) !== target.role
    if (targetId === actorId && (roleChanges || dto.deactivated === true)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.OWN_ACCESS_CHANGE,
        'You cannot change your own role or deactivate yourself.',
      )
    }
  }

  private actingStaff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('Staff routes run only for active staff (Access.staff).')
    return staff
  }

  private async accountIdOf(tx: Tx, subject: string): Promise<string | null> {
    const account = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
    return account?.id ?? null
  }

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('Staff routes run only with a resolved centre (Access.staff).')
    return centre.id
  }
}
