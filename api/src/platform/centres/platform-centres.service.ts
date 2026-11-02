import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'

import { CentreStatus, Prisma, StaffRole } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { defaultBookingRows } from '../../booking/rules/default-booking-rules'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { AppConfigService } from '../../config/app-config.service'
import { normalizeEmail } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { defaultGroupRow } from '../../pricing/customer-groups/default-group'
import { defaultNumberSeriesRows, localYearOf } from '../../sales/billing/default-number-series'
import { InvitationSender, StaffInvitation, StaffService } from '../../staff/staff.service'
import { MODULE_COLUMNS_SELECT } from '../../tenancy/centre-modules'
import { CentreResolver } from '../../tenancy/centre-resolver.service'
import { centreWebHosts, webOriginOf } from '../../utils/web-origin.utils'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import {
  assertErasuresReapplied,
  assertNoImportHolds,
  assertNoRunningRestore,
  importInProgress,
} from '../snapshots/data-job.runner'
import {
  AdminInvitationDto,
  CreateCentreDto,
  PlatformCentreDto,
  PlatformCentreQueryDto,
  PlatformCentreSummaryDto,
} from './platform-centre.dto'
import { CentreAdminStatusEnum } from './platform-centre.enum'
import { PlatformCentre, PlatformCentreMapper } from './platform-centre.mapper'
import { reservedSlugsFor } from './reserved-slugs'

const CENTRE_SELECT = {
  id: true,
  name: true,
  slug: true,
  customDomain: true,
  status: true,
  suspendedAt: true,
  currency: true,
  defaultLanguage: true,
  timezone: true,
  createdAt: true,
  ...MODULE_COLUMNS_SELECT,
} as const satisfies Prisma.CentreSelect

const ORDER_BY: Prisma.CentreOrderByWithRelationInput[] = [{ name: 'asc' }, { id: 'asc' }]

/** The audited columns of a centre (configuration only). */
const auditedCentre = (centre: PlatformCentre): Record<string, unknown> => ({
  name: centre.name,
  slug: centre.slug,
  customDomain: centre.customDomain,
  status: centre.status,
  suspendedAt: centre.suspendedAt,
  currency: centre.currency,
  defaultLanguage: centre.defaultLanguage,
  timezone: centre.timezone,
})

const centreHasAdmin = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.CENTRE_HAS_ADMIN,
    'This centre already has an active centre admin.',
  )

const domainNotAllowed = () =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ErrorCodeEnum.CENTRE_DOMAIN_NOT_ALLOWED,
    'This domain cannot be a custom domain of a centre.',
  )

/**
 * PLT-1 / PLT-2 (design §7). Every method is a sequence of steps, each one `PlatformDb.run` or a call into
 * `StaffService` (whose own steps are `TenantDb.run`, with Keycloak calls between them), never one inside another.
 */
@Injectable()
export class PlatformCentresService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly actors: ActorContextStore,
    private readonly staff: StaffService,
    private readonly resolver: CentreResolver,
    private readonly audit: AuditService,
    private readonly mapper: PlatformCentreMapper,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  /** One platform transaction, so the page and the count are one snapshot. */
  list(query: PlatformCentreQueryDto): Promise<{ data: PlatformCentreDto[]; total: number }> {
    const search = query.search ? { contains: query.search, mode: 'insensitive' as const } : undefined
    const where: Prisma.CentreWhereInput = {
      deletedAt: null,
      ...(query.status !== undefined ? { status: this.mapper.mapCentreStatusFromDto(query.status) } : {}),
      ...(search ? { OR: [{ name: search }, { slug: search }, { customDomain: search }] } : {}),
    }
    return this.platformDb.run(async (tx) => {
      const centres = await tx.centre.findMany({
        where,
        select: CENTRE_SELECT,
        orderBy: ORDER_BY,
        take: query.pageSize,
        skip: query.pageNumber * query.pageSize,
      })
      const total = await tx.centre.count({ where })
      return { data: await this.mapCentres(tx, centres), total }
    })
  }

  summary(): Promise<PlatformCentreSummaryDto> {
    return this.platformDb.run(async (tx) => {
      const active = await tx.centre.count({ where: { deletedAt: null, status: CentreStatus.active } })
      const suspended = await tx.centre.count({ where: { deletedAt: null, status: CentreStatus.suspended } })
      const prelive = await tx.centre.count({ where: { deletedAt: null, status: CentreStatus.prelive } })
      return { active, suspended, prelive }
    })
  }

  /**
   * Design §7, three steps without a request transaction: (1) the centre, its site, its default customer group (pricing
   * design §3), its default booking rules (customer-booking design §3), its default number series (payments design §2.10) and the audit entry; (2) its hosts as Keycloak redirect URIs; (3) the first admin's invitation. A
   * failure of 2 or 3 is logged and still answers 201, with `adminStatus: 'none'`: the console offers the invitation
   * again (Review Focus 4).
   */
  async create(dto: CreateCentreDto): Promise<PlatformCentreDto> {
    this.checkSlug(dto.slug)
    if (dto.customDomain !== null) this.checkCustomDomain(dto.customDomain)
    const actorId = await this.actor.accountId()
    let centre: PlatformCentre
    try {
      centre = await this.platformDb.run(async (tx) => {
        const created = await tx.centre.create({
          data: this.mapper.createCentreFromDto(dto, { updatedBy: actorId }),
          select: CENTRE_SELECT,
        })
        // Pricing invariant (pricing design §3): every centre has its default group, created with it.
        await tx.customerGroup.create({
          data: { ...defaultGroupRow(created.id, created.defaultLanguage), updatedBy: actorId },
        })
        // Booking invariant (customer-booking design §3): its settings and one current cancellation policy.
        const booking = defaultBookingRows(created.id, actorId)
        await tx.centreSettings.create({ data: booking.settings })
        await tx.cancellationPolicy.create({ data: booking.policy })
        await tx.benefitProvider.create({ data: booking.benefitProvider })
        // Payments invariant (payments design §2.10): the three series a document is numbered from.
        await tx.numberSeries.createMany({
          data: defaultNumberSeriesRows(created.id, localYearOf(new Date(), created.timezone), actorId),
        })
        await this.audit.recordPlatform(
          tx,
          { entityType: 'Centre', entityId: created.id, oldValues: null, newValues: auditedCentre(created) },
          actorId,
        )
        return created
      })
    } catch (err: unknown) {
      const taken = this.takenError(err)
      if (taken) throw taken
      throw err
    }
    try {
      await this.staff.registerCentreWebHosts(this.webHostsOf(centre))
      await this.staff.invite(centre.id, { staff: this.firstAdmin(dto.firstAdminEmail), ...this.senderFor(centre) })
    } catch (err: unknown) {
      this.logger.warn({
        message: 'First centre admin not invited',
        code: 'CENTRE_ADMIN_INVITE_FAILED',
        centreId: centre.id,
        reason: err instanceof Error ? err.message : String(err),
      })
    }
    return this.platformDb.run((tx) => this.read(tx, centre.id))
  }

  suspend(centreId: string): Promise<PlatformCentreDto> {
    return this.setStatus(centreId, CentreStatus.suspended)
  }

  reactivate(centreId: string): Promise<PlatformCentreDto> {
    return this.setStatus(centreId, CentreStatus.active)
  }

  /**
   * 409 CENTRE_HAS_ADMIN while an active centre admin has signed in with 2FA. Otherwise the pending centre-admin
   * invitation with this e-mail is resent, or a new one goes out; the hosts are registered again first (idempotent).
   * Unlike `create`, a failed Keycloak call or e-mail answers its error: the console shows it and the row stays.
   */
  async inviteAdmin(centreId: string, dto: AdminInvitationDto): Promise<void> {
    const email = normalizeEmail(dto.email)
    // Mirrors the caller's account first, so the membership's `updatedBy` is known.
    await this.actor.accountId()
    const { centre, pendingId } = await this.platformDb.run(async (tx) => {
      const found = await tx.centre.findUniqueOrThrow({
        where: { id: centreId, deletedAt: null },
        select: CENTRE_SELECT,
      })
      const admins = await tx.staffMember.findMany({
        where: { centreId, role: StaffRole.centre_admin, deactivatedAt: null, deletedAt: null },
        select: { id: true, activatedAt: true, userAccount: { select: { email: true } } },
      })
      if (admins.some((admin) => admin.activatedAt !== null)) throw centreHasAdmin()
      return { centre: found, pendingId: admins.find((admin) => admin.userAccount.email === email)?.id ?? null }
    })
    await this.staff.registerCentreWebHosts(this.webHostsOf(centre))
    if (pendingId !== null) {
      await this.staff.resendInvitationAt(centreId, pendingId, this.senderFor(centre))
      return
    }
    const member = await this.staff.invite(centreId, { staff: this.firstAdmin(email), ...this.senderFor(centre) })
    if (member.invitationSentAt === null) {
      throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.IDENTITY_UNAVAILABLE, 'Service unavailable.')
    }
  }

  /**
   * Design §2.4: a sole admin who lost the phone. The member is found by e-mail among the centre's active admins, 404
   * otherwise; the operator verifies the person outside the system. The hosts are registered again first (idempotent):
   * Keycloak refuses the e-mail's link for an unknown host, which must not come after the OTP is gone.
   */
  async resetAdminTwoFactor(centreId: string, dto: AdminInvitationDto): Promise<void> {
    const email = normalizeEmail(dto.email)
    // Mirrors the caller's account first, so the entry's actor is known.
    await this.actor.accountId()
    const { centre, adminId } = await this.platformDb.run(async (tx) => {
      const found = await tx.centre.findUniqueOrThrow({
        where: { id: centreId, deletedAt: null },
        select: CENTRE_SELECT,
      })
      const admin = await tx.staffMember.findFirst({
        where: {
          centreId,
          role: StaffRole.centre_admin,
          deactivatedAt: null,
          deletedAt: null,
          userAccount: { email },
        },
        select: { id: true },
      })
      return { centre: found, adminId: admin?.id ?? null }
    })
    if (adminId === null)
      throw new NotFoundException('This centre has no active centre admin with this e-mail address.')
    await this.staff.registerCentreWebHosts(this.webHostsOf(centre))
    await this.staff.resetTwoFactorAt(centreId, adminId, this.senderFor(centre))
  }

  /**
   * Idempotent: a centre already in `status` is answered as it is, with no write and no audit entry. The conditional
   * update makes two concurrent calls change (and audit) it once. The resolver cache is dropped for the slug and the
   * custom domain either way (other replicas follow within its 60 s TTL, design §5). No route can set `prelive`, and only
   * `golive` leaves it for `active` (data migration plan P11); suspending it works.
   */
  private async setStatus(centreId: string, status: CentreStatus): Promise<PlatformCentreDto> {
    const actorId = await this.actor.accountId()
    const result = await this.platformDb.run(async (tx) => {
      const before = await tx.centre.findUniqueOrThrow({
        where: { id: centreId, deletedAt: null },
        select: CENTRE_SELECT,
      })
      // T5 review: never reactivate under a running restore (the data-job lock orders this against its start).
      const locked = await this.lockStatus(tx, centreId)
      if (status === CentreStatus.active) {
        await assertNoRunningRestore(tx, centreId)
        await assertErasuresReapplied(tx, centreId)
        await assertNoImportHolds(tx, centreId)
        if (locked.status === CentreStatus.prelive) throw importInProgress()
      }
      const suspendedAt = status === CentreStatus.suspended ? new Date() : null
      const { count } = await tx.centre.updateMany({
        where: { id: centreId, status: { not: status } },
        data: { status, suspendedAt, updatedBy: actorId },
      })
      if (count === 1) {
        await this.audit.recordPlatform(
          tx,
          {
            entityType: 'Centre',
            entityId: centreId,
            oldValues: { status: locked.status, suspendedAt: locked.suspendedAt },
            newValues: { status, suspendedAt },
          },
          actorId,
        )
      }
      return { before, dto: await this.read(tx, centreId) }
    })
    // After the commit: a lookup between an earlier invalidation and the commit would cache the old status again.
    this.resolver.invalidateCentre(result.before)
    return result.dto
  }

  /**
   * The status columns under a row lock (T3a review): a concurrent suspend or reactivate waits for this commit, so the
   * audit's old values are the state this call changes, never a stale read. Taken before the data-job lock
   * (`assertNoRunningRestore`), the order a restore's pass 2 uses (the centre row, then the advisory lock), so the two
   * never deadlock.
   */
  private async lockStatus(
    tx: PlatformTx,
    centreId: string,
  ): Promise<{ status: CentreStatus; suspendedAt: Date | null }> {
    const [row] = await tx.$queryRaw<{ status: CentreStatus; suspendedAt: Date | null }[]>`
      SELECT status::text AS status, suspended_at AS "suspendedAt" FROM centre WHERE id = ${centreId}::uuid FOR UPDATE`
    if (!row) throw new Error('A centre read in this step is missing.')
    return row
  }

  private async read(tx: PlatformTx, centreId: string): Promise<PlatformCentreDto> {
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: centreId, deletedAt: null },
      select: CENTRE_SELECT,
    })
    const [dto] = await this.mapCentres(tx, [centre])
    if (!dto) throw new Error('A mapped centre is missing.')
    return dto
  }

  private async mapCentres(tx: PlatformTx, centres: PlatformCentre[]): Promise<PlatformCentreDto[]> {
    const adminStatuses = await this.adminStatuses(
      tx,
      centres.map((centre) => centre.id),
    )
    return this.mapper.mapArrayPlatformCentreToDto(centres, { adminStatuses, baseDomain: this.centreBaseDomain() })
  }

  /**
   * Over active `centre_admin` memberships: `active` once one signed in with 2FA, `invited` while one has an
   * invitation out, else `none` (also for a membership whose setup e-mail failed: it is offered again).
   */
  private async adminStatuses(tx: PlatformTx, centreIds: string[]): Promise<Map<string, CentreAdminStatusEnum>> {
    const admins = await tx.staffMember.findMany({
      where: { centreId: { in: centreIds }, role: StaffRole.centre_admin, deactivatedAt: null, deletedAt: null },
      select: { centreId: true, activatedAt: true, invitationSentAt: true },
    })
    const statuses = new Map<string, CentreAdminStatusEnum>()
    for (const admin of admins) {
      if (admin.activatedAt !== null) {
        statuses.set(admin.centreId, CentreAdminStatusEnum.ACTIVE)
      } else if (admin.invitationSentAt !== null && statuses.get(admin.centreId) !== CentreAdminStatusEnum.ACTIVE) {
        statuses.set(admin.centreId, CentreAdminStatusEnum.INVITED)
      }
    }
    return statuses
  }

  private firstAdmin(email: string): StaffInvitation {
    return {
      email,
      role: StaffRoleEnum.CENTRE_ADMIN,
      canRefund: true,
      canExport: true,
      firstName: null,
      lastName: null,
    }
  }

  /** The setup link returns to the centre's own web origin (custom domain first), sent by the calling platform admin. */
  private senderFor(centre: PlatformCentre): InvitationSender {
    const host = centre.customDomain ?? `${centre.slug}.${this.centreBaseDomain()}`
    return { redirectUri: `${webOriginOf(this.config.publicWeb, host)}/`, actorSubject: this.actors.get().subject }
  }

  private webHostsOf(centre: PlatformCentre): string[] {
    return centreWebHosts(centre, this.baseDomains())
  }

  private checkSlug(slug: string): void {
    if (reservedSlugsFor(this.config.platformHost).has(slug)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.CENTRE_SLUG_RESERVED,
        'This slug is reserved for the platform.',
      )
    }
  }

  /**
   * Review Focus 5, case-insensitive (the DTO lower-cases the domain): never the platform host or under it, never a
   * centre base domain or under one (that host already resolves by slug, `CentreResolver`), never Keycloak's hosts
   * (public origin, admin base URL, OIDC issuer) or under them (T3a review). The api has no host of its own: it is
   * reached on the centre hosts and the platform host.
   */
  private checkCustomDomain(domain: string): void {
    const blocked = [this.config.platformHost, ...this.baseDomains(), ...this.identityProviderHosts()].map((host) =>
      host.toLowerCase(),
    )
    if (blocked.some((host) => domain === host || domain.endsWith(`.${host}`))) throw domainNotAllowed()
  }

  private takenError(err: unknown): AppException | null {
    const fields = uniqueViolationFields(err)
    if (fields === null) return null
    if (fields.some((field) => field === 'slug')) {
      return new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CENTRE_SLUG_TAKEN, 'This slug is already taken.')
    }
    if (fields.some((field) => field === 'custom_domain' || field === 'customDomain')) {
      return new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CENTRE_DOMAIN_TAKEN,
        'This domain is already used by another centre.',
      )
    }
    return null
  }

  private identityProviderHosts(): string[] {
    const urls = [this.config.keycloakPublicOrigin, this.config.keycloakAdmin.baseUrl, this.config.oidcIssuer]
    return urls.flatMap((url) => (url === undefined || !URL.canParse(url) ? [] : [new URL(url).hostname]))
  }

  /** The first `CENTRE_BASE_DOMAINS` entry: a centre without a custom domain is served at `<slug>.<it>`. */
  centreBaseDomain(): string {
    return this.baseDomains()[0] ?? ''
  }

  private baseDomains(): string[] {
    return this.config.tenancy.centreBaseDomains.map((domain) => domain.toLowerCase())
  }
}
