import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, Prisma, StaffMember, StaffRole } from '../../generated/prisma'
import {
  KeycloakRequiredActionEnum,
  KeycloakUser,
  StaffRoleOutcomeEnum,
} from '../apis/keycloak-admin/keycloak-admin.dto'
import { KeycloakAdminService } from '../apis/keycloak-admin/keycloak-admin.service'
import { AuditService } from '../audit/audit.service'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { StaffAccess } from '../auth/authorization/staff-access.reader'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { AppConfigService } from '../config/app-config.service'
import { normalizeEmail, UserAccountService } from '../identity/user-account.service'
import { CustomLogger } from '../logging/logger.service'
import { TrialAccessPort } from '../platform/trials/trial-access.port'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { webOriginOf } from '../utils/web-origin.utils'
import { InviteStaffDto, StaffMemberDto, StaffQueryDto, UpdateStaffDto } from './staff.dto'
import { StaffMapper } from './staff.mapper'

type Tx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** For the platform's reconciler, which must not import the Keycloak admin module itself. */
export { StaffRoleOutcomeEnum }

/**
 * An invitation as the service takes it: the admin's form (`InviteStaffDto`), or the platform's first centre admin,
 * whom nobody named (PLT-1). Keycloak 26's user profile asks for missing names on first sign-in, and the list shows
 * names only after activation anyway (ADR-0023).
 */
export type StaffInvitation = Omit<InviteStaffDto, 'firstName' | 'lastName'> & {
  firstName: string | null
  lastName: string | null
}

/** Where the setup e-mail's link returns to, and who sends it. */
export interface InvitationSender {
  /** The centre's public web origin with a trailing slash: the setup e-mail's link returns there. */
  redirectUri: string
  /** The inviting user's token `sub`; their UserAccount id becomes `updatedBy`. */
  actorSubject: string
}

interface InviteStaffInput extends InvitationSender {
  staff: StaffInvitation
}

/** One setup e-mail under the member's one-a-minute slot. */
interface SlottedSend {
  /** Throws when this member cannot have it, before the slot is claimed. */
  refuse: (member: StaffMember & { userAccount: { keycloakSubject: string } }) => void
  /** The 429's message. */
  rateLimited: string
  /** Every Keycloak call, outside any transaction. A throw releases the slot and writes no audit entry. */
  send: (keycloakSubject: string) => Promise<void>
  /** Not a change of state (T1): the entry stores `<key>: null → true`. Never a name or an e-mail. */
  audited: Record<string, boolean>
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
const UNTRUSTED_WHEN_UNVERIFIED = [PASSWORD_CREDENTIAL, OTP_CREDENTIAL]
const RESEND_COOLDOWN_MS = 60_000
const MS_PER_HOUR = 3_600_000

const WITH_ACCOUNT = { userAccount: true } as const

const AUDITED_ENTITY = 'StaffMember'

/** What a membership grants, as the audit stores it (design §2.3): never a name or an e-mail. */
const auditedGrant = (member: Pick<StaffMember, 'role' | 'canRefund' | 'canExport'>) => ({
  role: member.role,
  canRefund: member.canRefund,
  canExport: member.canExport,
})

const auditedMember = (member: Pick<StaffMember, 'role' | 'canRefund' | 'canExport' | 'deactivatedAt'>) => ({
  ...auditedGrant(member),
  deactivated: member.deactivatedAt !== null,
})

/** By e-mail: names of members who have not signed in here yet are not shown, so they must not order the list. */
const ORDER_BY: Prisma.StaffMemberOrderByWithRelationInput[] = [{ userAccount: { email: 'asc' } }, { id: 'asc' }]

const accountDisabled = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.STAFF_ACCOUNT_DISABLED,
    'The account with this e-mail address is disabled.',
  )

/** A member whose login was deleted stays only for the history: nothing brings them back (design §2.4). */
const accountBeingErased = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.ACCOUNT_ERASURE_PENDING, 'This account is being deleted.')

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
    private readonly audit: AuditService,
    private readonly keycloak: KeycloakAdminService,
    private readonly userAccounts: UserAccountService,
    private readonly mapper: StaffMapper,
    private readonly config: AppConfigService,
    private readonly trials: TrialAccessPort,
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

  /**
   * Design §4: the centre's hosts as web-client redirect URIs, before its first admin is invited (PLT-1). Here because
   * only the staff module talks to the Keycloak admin API (dependency-cruiser `keycloak-admin-only-from-staff`).
   */
  registerCentreWebHosts(hosts: string[]): Promise<void> {
    return this.keycloak.ensureWebRedirectHosts(hosts)
  }

  /** Trial design §4.3, S12: a purged trial's hosts leave the web client's redirect URIs again. */
  unregisterCentreWebHosts(hosts: string[]): Promise<void> {
    return this.keycloak.removeWebRedirectHosts(hosts)
  }

  /** Trial design §4.2: an expired trial's account is signed out everywhere. A user already gone is done. */
  signOutTrialAccount(keycloakSubject: string): Promise<void> {
    return this.keycloak.logoutUserIfPresent(keycloakSubject)
  }

  /** Trial design §4.3: a purged trial's account is signed out and deleted in Keycloak. A user already gone is done. */
  async deleteTrialAccount(keycloakSubject: string): Promise<void> {
    await this.keycloak.logoutUserIfPresent(keycloakSubject)
    await this.keycloak.deleteUser(keycloakSubject)
  }

  /**
   * Trial design §4.3: a failed signup's account whose subject was never recorded, found by its trial username. None
   * found is done. A platform admin is never deleted, whatever its e-mail.
   */
  async deleteTrialAccountByEmail(email: string): Promise<void> {
    const user = await this.keycloak.findUserByEmail(email.toLowerCase())
    if (!user || (await this.keycloak.findPlatformAdmin(user.id)) !== false) return
    await this.deleteTrialAccount(user.id)
  }

  /**
   * ADR-0035 draft: the platform's staff-role reconciler grants or revokes `staff` on a Keycloak user (a platform admin
   * is never revoked). Here for the same reason as `registerCentreWebHosts`; which accounts qualify is decided by the
   * caller.
   */
  ensureStaffRole(keycloakSubject: string): Promise<StaffRoleOutcomeEnum> {
    return this.keycloak.ensureStaffRole(keycloakSubject)
  }

  revokeStaffRole(keycloakSubject: string): Promise<StaffRoleOutcomeEnum> {
    return this.keycloak.revokeStaffRole(keycloakSubject)
  }

  /** `POST /staff` (`@ManualTenantTransaction()`): an invitation at the request's centre by its admin. */
  create(dto: InviteStaffDto): Promise<StaffMemberDto> {
    const centre = this.centre()
    return this.invite(centre.id, {
      staff: dto,
      redirectUri: this.centreOrigin(centre),
      actorSubject: this.actors.get().subject,
    })
  }

  /**
   * Design §6: Keycloak find-or-create + role `staff`, the membership, then the setup e-mail. No transaction is open
   * during a Keycloak call: each database step is its own `TenantDb.run`. A failed e-mail still answers the member,
   * with `invitationSentAt: null`. The answer carries the names the admin typed, never the names an existing account
   * registered (GDPR, review of T5). Reused by the platform module for a centre's first admin (PLT-1).
   */
  async invite(centreId: string, input: InviteStaffInput): Promise<StaffMemberDto> {
    const email = normalizeEmail(input.staff.email)
    // Fast path on the mirrored e-mail; the authoritative check is by subject in step 3.
    const active = await this.tenantDb.run(centreId, async (tx) => {
      // Trial design §3.2: an anonymous trial invites no one (no spam relay through our mail, no staff role).
      await this.trials.assertNotTrialCentre(tx, centreId)
      return tx.staffMember.count({ where: { deactivatedAt: null, deletedAt: null, userAccount: { email } } })
    })
    if (active > 0) throw staffExists()

    const { user, isNew } = await this.findOrCreateUser(email, input.staff)
    if (!user.enabled) throw accountDisabled()
    // Before the role: a trial account never holds `staff`, so Keycloak never asks it for OTP (trial design §3.2).
    await this.tenantDb.run(centreId, (tx) => this.trials.assertNotTrialAccount(tx, user.id, user.email))
    // Untrusted credentials go before the role: an unverified account never holds `staff` with a password or OTP
    // someone else may have set.
    const credentials = isNew ? new Set<string>() : await this.trustedCredentials(user)
    await this.keycloak.grantStaffRole(user.id)

    const memberId = await this.tenantDb.run(centreId, (tx) => this.saveMember(tx, centreId, input, user, isNew))
    // Granted again once the membership is committed (ADR-0035 draft): a reconciler run between the first grant and the
    // commit saw no keeping membership and may have revoked it. Best effort: the e-mail still goes out, and the next
    // reconcile run grants it.
    await this.tryGrantStaffRole(user.id, memberId)

    const sent = await this.trySendSetupEmail(user.id, this.setupActions(user, credentials), input.redirectUri)
    return this.tenantDb.run(centreId, async (tx) => {
      const where = { centreId_id: { centreId, id: memberId } }
      const member = sent
        ? await tx.staffMember.update({ where, data: { invitationSentAt: new Date() }, include: WITH_ACCOUNT })
        : await tx.staffMember.findUniqueOrThrow({ where, include: WITH_ACCOUNT })
      return this.mapper.mapStaffMemberToDto(member, {
        firstName: input.staff.firstName,
        lastName: input.staff.lastName,
      })
    })
  }

  /** `POST /staff/{id}/invitation` (`@ManualTenantTransaction()`), at the request's centre by its admin. */
  resendInvitation(staffMemberId: string): Promise<void> {
    const centre = this.centre()
    return this.resendInvitationAt(centre.id, staffMemberId, {
      redirectUri: this.centreOrigin(centre),
      actorSubject: this.actors.get().subject,
    })
  }

  /**
   * Only for an active member who never signed in with 2FA, at most once a minute per member. The realm role `staff` is
   * granted again (idempotent): a reconciler may have revoked it since (ADR-0035 draft). No CLS: the platform module
   * resends a centre's first-admin invitation with it (PLT-1).
   */
  resendInvitationAt(centreId: string, staffMemberId: string, sender: InvitationSender): Promise<void> {
    return this.sendInSlot(centreId, staffMemberId, sender.actorSubject, {
      refuse: (member) => {
        if (member.activatedAt !== null) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCodeEnum.STAFF_ALREADY_ACTIVE,
            'This staff member has already signed in with two factors.',
          )
        }
      },
      rateLimited: 'An invitation was sent to this staff member less than a minute ago.',
      send: async (keycloakSubject) => {
        const user = await this.keycloak.getUser(keycloakSubject)
        if (!user.enabled) throw accountDisabled()
        // As on invite: untrusted credentials go before the role.
        const actions = this.setupActions(user, await this.trustedCredentials(user))
        await this.keycloak.grantStaffRole(user.id)
        await this.keycloak.sendSetupEmail(user.id, actions, sender.redirectUri)
      },
      audited: { invitationResent: true },
    })
  }

  /** `POST /staff/{id}/two-factor-reset` (`@ManualTenantTransaction()`), at the request's centre by its admin. */
  resetTwoFactor(staffMemberId: string): Promise<void> {
    const centre = this.centre()
    return this.resetTwoFactorAt(centre.id, staffMemberId, {
      redirectUri: this.centreOrigin(centre),
      actorSubject: this.actors.get().subject,
    })
  }

  /**
   * Design §2.4, a lost authenticator: the member's OTP credentials go, their sessions end (a lost phone may be a stolen
   * one), then Keycloak's setup e-mail goes out, in that order. It is one identity, so this reaches every centre where
   * the person is staff; the password stays, and the link goes only to the person's own e-mail, so the caller gains no
   * access. No CLS: the platform module resets a sole admin with it.
   */
  resetTwoFactorAt(centreId: string, staffMemberId: string, sender: InvitationSender): Promise<void> {
    return this.sendInSlot(centreId, staffMemberId, sender.actorSubject, {
      refuse: (member) => {
        if (member.userAccount.keycloakSubject === sender.actorSubject) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCodeEnum.OWN_ACCESS_CHANGE,
            'You cannot reset your own two-factor sign-in.',
          )
        }
        if (member.activatedAt === null) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCodeEnum.STAFF_NOT_ACTIVATED,
            'This staff member has not signed in with two factors yet.',
          )
        }
      },
      rateLimited: 'A setup e-mail was sent to this staff member less than a minute ago.',
      send: async (keycloakSubject) => {
        // Both before the first deletion: a refused reset must leave the account as it was.
        const user = await this.keycloak.getUser(keycloakSubject)
        if (!user.enabled) throw accountDisabled()
        if (await this.keycloak.isPlatformAdmin(user.id)) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCodeEnum.STAFF_TWO_FACTOR_RESET_REFUSED,
            'The two-factor sign-in of a platform admin cannot be reset.',
          )
        }
        const credentials = await this.keycloak.getCredentials(user.id)
        for (const credential of credentials.filter(({ type }) => type === OTP_CREDENTIAL)) {
          await this.keycloak.deleteCredential(user.id, credential.id)
        }
        await this.keycloak.logoutUser(user.id)
        await this.keycloak.sendSetupEmail(user.id, [KeycloakRequiredActionEnum.CONFIGURE_TOTP], sender.redirectUri)
      },
      audited: { twoFactorReset: true },
    })
  }

  /**
   * The send slot (`invitationSentAt`) is claimed in the database first, so concurrent calls cannot both mail, and
   * released again when Keycloak fails or refuses. The audit entry has its own step after Keycloak: an append-only entry
   * must not claim a mail that a failed send never delivered.
   */
  private async sendInSlot(
    centreId: string,
    staffMemberId: string,
    actorSubject: string,
    { refuse, rateLimited, send, audited }: SlottedSend,
  ): Promise<void> {
    const now = new Date()
    const claimed = await this.tenantDb.run(centreId, async (tx) => {
      // A resend grants `staff` and a reset mails Keycloak's setup: neither for a trial's account (trial design §3.2).
      await this.trials.assertNotTrialCentre(tx, centreId)
      const member = await tx.staffMember.findUniqueOrThrow({
        where: { centreId_id: { centreId, id: staffMemberId }, deactivatedAt: null, deletedAt: null },
        include: WITH_ACCOUNT,
      })
      refuse(member)
      const cooldownStart = new Date(now.getTime() - RESEND_COOLDOWN_MS)
      const { count } = await tx.staffMember.updateMany({
        where: {
          centreId,
          id: staffMemberId,
          OR: [{ invitationSentAt: null }, { invitationSentAt: { lte: cooldownStart } }],
        },
        data: { invitationSentAt: now, updatedBy: await this.accountIdOf(tx, actorSubject) },
      })
      if (count === 0) throw new AppException(HttpStatus.TOO_MANY_REQUESTS, ErrorCodeEnum.RATE_LIMITED, rateLimited)
      return {
        subject: member.userAccount.keycloakSubject,
        previous: { invitationSentAt: member.invitationSentAt, updatedBy: member.updatedBy },
      }
    })
    try {
      await send(claimed.subject)
    } catch (err: unknown) {
      await this.tenantDb.run(centreId, (tx) =>
        tx.staffMember.updateMany({
          where: { centreId, id: staffMemberId, invitationSentAt: now },
          data: claimed.previous,
        }),
      )
      throw err
    }
    await this.tenantDb.run(centreId, async (tx) =>
      this.recordChange(tx, centreId, await this.accountIdOf(tx, actorSubject), {
        entityType: AUDITED_ENTITY,
        entityId: staffMemberId,
        // Not `null`, which reads as "created".
        oldValues: {},
        newValues: audited,
      }),
    )
  }

  /**
   * `PATCH /staff/{id}` (`@ManualTenantTransaction()`): one tenant step, then, when it reactivated the member, the realm
   * role `staff` granted again after the commit (the reconciler revokes it from a deactivated member, ADR-0035 draft).
   * Only for a member who keeps `staff` (activated, or invited within the lifespan), as the reconciler decides. A
   * failed grant is logged, not answered: the change is committed, and the next reconcile run grants the role.
   */
  async update(staffMemberId: string, dto: UpdateStaffDto): Promise<StaffMemberDto> {
    const { member, reactivatedSubject } = await this.tenantDb.run(this.centreId(), () =>
      this.updateMember(staffMemberId, dto),
    )
    if (reactivatedSubject !== null) await this.tryGrantStaffRole(reactivatedSubject, staffMemberId)
    return member
  }

  /** A post-commit grant: a failure is logged (the exception's own message, never a raw transport error) and swallowed. */
  private async tryGrantStaffRole(keycloakSubject: string, staffMemberId: string): Promise<void> {
    try {
      await this.keycloak.grantStaffRole(keycloakSubject)
    } catch (err: unknown) {
      this.logger.warn({
        message: 'Staff role not granted after the commit',
        code: 'STAFF_ROLE_GRANT_FAILED',
        staffMemberId,
        reason: err instanceof HttpException ? err.message : 'unexpected error',
      })
    }
  }

  /**
   * The update step. The acting admin, the target and every active centre admin are re-read with a row lock (the
   * guard's actor context is a snapshot), in id order, so two admins changing each other serialise and the centre
   * never ends up without an active admin.
   */
  /** Whether a membership qualifies for `staff` (ADR-0035 draft): activated, or its invitation within the lifespan. */
  private qualifiesForStaff(member: { activatedAt: Date | null; invitationSentAt: Date | null }): boolean {
    if (member.activatedAt !== null) return true
    const lifespanMs = this.config.keycloakAdmin.invitationLifespanHours * MS_PER_HOUR
    return member.invitationSentAt !== null && member.invitationSentAt.getTime() > Date.now() - lifespanMs
  }

  private async updateMember(
    staffMemberId: string,
    dto: UpdateStaffDto,
  ): Promise<{ member: StaffMemberDto; reactivatedSubject: string | null }> {
    const centreId = this.centreId()
    const actor = this.actingStaff()
    const locked = await this.txHost.tx.$queryRaw<LockedMember[]>`
      SELECT id::text AS id, user_account_id::text AS "userAccountId", role::text AS role,
             deactivated_at IS NOT NULL AS deactivated
      FROM identity_staff_member
      WHERE centre_id = ${centreId}::uuid AND deleted_at IS NULL
        AND (id = ${staffMemberId}::uuid OR id = ${actor.staffMemberId}::uuid
             OR (role = 'centre_admin' AND deactivated_at IS NULL))
      ORDER BY id
      FOR UPDATE`
    const where = { centreId_id: { centreId, id: staffMemberId } }
    const { userAccount, ...member } = await this.txHost.tx.staffMember.findUniqueOrThrow({
      where: { ...where, deletedAt: null },
      include: { userAccount: { select: { erasureRequestedAt: true } } },
    })
    if (userAccount.erasureRequestedAt !== null) throw accountBeingErased()
    const acting = this.checkActingAdmin(locked, actor)
    this.checkAdminChange(locked, member.id, actor.staffMemberId, dto)

    const data = this.mapper.patchStaffMemberFromDto(dto, member, { updatedBy: acting.userAccountId, now: new Date() })
    const updated = await this.txHost.tx.staffMember.update({ where, data, include: WITH_ACCOUNT })
    await this.audit.record(this.txHost.tx, {
      entityType: AUDITED_ENTITY,
      entityId: member.id,
      oldValues: auditedMember(member),
      newValues: auditedMember(updated),
    })
    const reactivated =
      member.deactivatedAt !== null && updated.deactivatedAt === null && this.qualifiesForStaff(updated)
    return {
      member: this.mapper.mapStaffMemberToDto(updated),
      reactivatedSubject: reactivated ? updated.userAccount.keycloakSubject : null,
    }
  }

  /**
   * Invite step 3: the UserAccount mirror, then a new membership or the reactivated one. Only a Keycloak user created
   * by this invitation gets the typed names in the mirror; an existing account's mirror is never written with names
   * the admin typed (it is created with the e-mail only when missing, and synced from the token on `GET /me`).
   */
  private async saveMember(
    tx: Tx,
    centreId: string,
    input: InviteStaffInput,
    user: KeycloakUser,
    isNew: boolean,
  ): Promise<string> {
    const { firstName, lastName } = input.staff
    const userAccountId = isNew
      ? await this.userAccounts.syncIdentity(tx, { subject: user.id, email: user.email, firstName, lastName })
      : ((await this.liveAccountIdOf(tx, user.id)) ??
        (await this.userAccounts.syncIdentity(tx, {
          subject: user.id,
          email: user.email,
          firstName: null,
          lastName: null,
        })))
    const updatedBy = await this.accountIdOf(tx, input.actorSubject)
    const existing = await tx.staffMember.findUnique({
      where: { centreId_userAccountId: { centreId, userAccountId } },
    })
    if (existing?.deactivatedAt === null) throw staffExists()
    if (existing) {
      const reactivated = await tx.staffMember.update({
        where: { centreId_id: { centreId, id: existing.id } },
        data: this.mapper.reactivateStaffMemberFromDto(input.staff, { updatedBy }),
      })
      await this.recordChange(tx, centreId, updatedBy, {
        entityType: AUDITED_ENTITY,
        entityId: existing.id,
        oldValues: auditedMember(existing),
        newValues: auditedMember(reactivated),
      })
      return existing.id
    }
    try {
      const created = await tx.staffMember.create({
        data: this.mapper.createStaffMemberFromDto(input.staff, { centreId, userAccountId, updatedBy }),
      })
      await this.recordChange(tx, centreId, updatedBy, {
        entityType: AUDITED_ENTITY,
        entityId: created.id,
        oldValues: null,
        newValues: auditedGrant(created),
      })
      return created.id
    } catch (err: unknown) {
      // A concurrent invitation of the same person won the unique (centre, account).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw staffExists()
      throw err
    }
  }

  /** A new user, or the existing one. A user created concurrently (Keycloak 409) is read again. */
  private async findOrCreateUser(
    email: string,
    staff: StaffInvitation,
  ): Promise<{ user: KeycloakUser; isNew: boolean }> {
    const found = await this.keycloak.findUserByEmail(email)
    if (found) return { user: found, isNew: false }
    const { firstName, lastName } = staff
    const id = await this.keycloak.createUser({ email, firstName, lastName })
    if (id === null) {
      const raced = await this.keycloak.findUserByEmail(email)
      if (!raced) {
        throw new AppException(
          HttpStatus.SERVICE_UNAVAILABLE,
          ErrorCodeEnum.IDENTITY_UNAVAILABLE,
          'Service unavailable.',
        )
      }
      return { user: raced, isNew: false }
    }
    return { user: { id, email, emailVerified: false, enabled: true, firstName, lastName }, isNew: true }
  }

  /**
   * The credential types the setup may rely on. An account whose e-mail was never verified may have been registered
   * by anyone who typed that address (T1): its password and OTP are untrusted and deleted before the invitation.
   */
  private async trustedCredentials(user: KeycloakUser): Promise<Set<string>> {
    const credentials = await this.keycloak.getCredentials(user.id)
    if (user.emailVerified) return new Set(credentials.map((credential) => credential.type))
    const kept: string[] = []
    // The password first: if a later deletion fails, the account is at worst left without a known password.
    const ordered = [...credentials].sort(
      (a, b) => Number(b.type === PASSWORD_CREDENTIAL) - Number(a.type === PASSWORD_CREDENTIAL),
    )
    for (const credential of ordered) {
      if (UNTRUSTED_WHEN_UNVERIFIED.includes(credential.type)) {
        await this.keycloak.deleteCredential(user.id, credential.id)
      } else {
        kept.push(credential.type)
      }
    }
    return new Set(kept)
  }

  /**
   * Without a (trusted) password the user sets one, without OTP they configure it, an unverified e-mail is verified.
   * An account that needs none of them still gets the (empty-action) invitation e-mail: the answer must not tell the
   * admin that the address belongs to a fully set-up account (review of T5).
   */
  private setupActions(user: KeycloakUser, credentials: Set<string>): KeycloakRequiredActionEnum[] {
    return [
      ...(credentials.has(PASSWORD_CREDENTIAL) ? [] : [KeycloakRequiredActionEnum.UPDATE_PASSWORD]),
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

  /**
   * The centre's own admin, or the platform on its first-admin path (PLT-1), which has no staff actor here (design §2.3).
   * In the invitation's own tenant step.
   */
  private recordChange(
    tx: Tx,
    centreId: string,
    actorAccountId: string | null,
    change: Parameters<AuditService['record']>[1],
  ): Promise<void> {
    if (this.actors.get().staff) return this.audit.record(tx, change)
    return this.audit.recordAs(tx, centreId, change, ActorKind.platform_admin, actorAccountId)
  }

  private actingStaff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('Staff routes run only for active staff (Access.staff).')
    return staff
  }

  /** The account of a Keycloak user an invitation found; the sync would refuse one in erasure, so this does too. */
  private async liveAccountIdOf(tx: Tx, subject: string): Promise<string | null> {
    const account = await tx.userAccount.findUnique({
      where: { keycloakSubject: subject },
      select: { id: true, erasureRequestedAt: true },
    })
    if (account && account.erasureRequestedAt !== null) throw accountBeingErased()
    return account?.id ?? null
  }

  private async accountIdOf(tx: Tx, subject: string): Promise<string | null> {
    const account = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
    return account?.id ?? null
  }

  private centreId(): string {
    return this.centre().id
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('Staff routes run only with a resolved centre (Access.staff).')
    return centre
  }

  /**
   * The centre's public web origin, from the resolved centre and config only (never the raw Host or X-Forwarded-*
   * headers): Keycloak's link returns there after the setup.
   */
  private centreOrigin(centre: ResolvedCentre): string {
    return `${webOriginOf(this.config.publicWeb, centre.webHost)}/`
  }
}
