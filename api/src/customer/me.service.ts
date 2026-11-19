import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { randomBytes } from 'node:crypto'

import { BookingPickMode, ConsentKind, Language, PersonRelation, Prisma } from '../../generated/prisma'
import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { instantAt, todayIn } from '../catalogue/availability/local-time'
import { LanguageEnum } from '../centre/centre-context.enum'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { uniqueViolationFields } from '../common/exceptions/unique-violation'
import { AccountStep, isAccountConflict, normalizeEmail, UserAccountService } from '../identity/user-account.service'
import { CustomLogger } from '../logging/logger.service'
import { TrialAccessPort } from '../platform/trials/trial-access.port'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { ConsentService } from './consent.service'
import { VERIFIED_DOCUMENT_MEMBERSHIP } from './document-status'
import { LIVE_PROFILE } from './live-profile'
import {
  CreateMyProfileDto,
  EntryCodeDto,
  MeDto,
  MyProfileCreatedDto,
  MyProfileDto,
  UpdateMyProfileDto,
} from './me.dto'
import { PreferredPickModeEnum } from './me.enum'
import { MeMapper, ProfileExtra, ProfileWithSelf } from './me.mapper'
import { normalizePhone, phoneRegionFor } from './phone'
import { CustomerProfileLock } from './profile-lock'

const LANGUAGES: Record<LanguageEnum, Language> = { [LanguageEnum.CS]: Language.cs, [LanguageEnum.EN]: Language.en }
const PICK_MODES: Record<PreferredPickModeEnum, BookingPickMode> = {
  [PreferredPickModeEnum.CALENDAR]: BookingPickMode.calendar,
  [PreferredPickModeEnum.TIME_SLOTS]: BookingPickMode.time_slots,
}

/** The booking token's shape, so `search-query.ts`'s `QR_TOKEN` already keeps it out of a name search. */
const ENTRY_TOKEN_BYTES = 32

/** The `self` person, the latest marketing consent and the verified document groups: what `MyProfileDto` shows. */
const PROFILE_INCLUDE = {
  people: { where: { relation: PersonRelation.self }, select: { firstName: true, lastName: true }, take: 1 },
  consents: {
    where: { kind: ConsentKind.marketing },
    orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
    select: { granted: true },
    take: 1,
  },
  groupMemberships: {
    where: VERIFIED_DOCUMENT_MEMBERSHIP,
    select: { groupId: true, validFrom: true, validUntil: true, revokedAt: true, group: { select: { name: true } } },
    orderBy: [{ group: { sortOrder: 'asc' } }, { id: 'asc' }],
  },
} satisfies Prisma.CustomerProfileInclude

const profileExists = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PROFILE_EXISTS, 'You already have a profile at this centre.')
const emailHeldElsewhere = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.ACCOUNT_CONFLICT,
    'Another account already has a profile with this e-mail address at this centre.',
  )
const profileNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.PROFILE_NOT_FOUND, 'You have no profile at this centre yet.')

/**
 * The caller's identity and profile at the request's centre (design §2, §6). Every query runs in the request's tenant
 * transaction, so row level security keeps it to this centre.
 */
@Injectable()
export class MeService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly accounts: UserAccountService,
    private readonly consents: ConsentService,
    private readonly mapper: MeMapper,
    private readonly profileLock: CustomerProfileLock,
    private readonly trials: TrialAccessPort,
    private readonly logger: CustomLogger,
  ) {}

  /**
   * Idempotent identity sync (R4): the account mirror, the linked profile's e-mail and the staff sign-in.
   * `@ManualTenantTransaction()`: one tenant step, or, when the sync hits `ACCOUNT_CONFLICT`, a repair of the e-mail
   * holder's stale mirror (a Keycloak read between steps, no transaction open) and one retry (design §10 T6).
   */
  async get(user: AuthenticatedUser): Promise<MeDto> {
    const centreId = this.centre().id
    const step: AccountStep = (fn) => this.tenantDb.run(centreId, fn)
    try {
      return await step(() => this.syncAndRead(user))
    } catch (err: unknown) {
      if (!isAccountConflict(err) || !(await this.accounts.releaseStaleEmail(step, user.email))) throw err
      return step(() => this.syncAndRead(user))
    }
  }

  /** `get`'s step, in the active tenant transaction. */
  private async syncAndRead(user: AuthenticatedUser): Promise<MeDto> {
    const actor = this.actors.get()
    const accountId = await this.accounts.sync(this.txHost.tx, user)
    const account = await this.txHost.tx.userAccount.findUniqueOrThrow({ where: { id: accountId } })
    // Trial design §3.2 S3: a trial account's first `me` anywhere but its trial goes no further.
    this.trials.assertMayActAt(account.trialCentreId, user, this.centre().id)
    const profile = await this.findOwnProfile(accountId)
    if (profile) await this.syncProfileEmail(profile, user, accountId)
    if (profile) await this.recordActivity(profile)
    // A trial admin signs in with a password only (trial design §3.2), and counts as activated all the same.
    if (actor.staff && (actor.twoFactor || actor.trial))
      await this.recordStaffSignIn(actor.staff.staffMemberId, user.authTime, accountId)
    const claimableProfile = !profile && (await this.findClaimable(user)) !== null
    const current = profile ? await this.findOwnProfile(accountId) : null
    return this.mapper.mapMeToDto(account, current, { ...(await this.readAt()), actor, claimableProfile })
  }

  /**
   * Onboarding at this centre (AUTH-1, GDPR-3): claims the desk profile with the verified e-mail (ADR-0008) or creates
   * one with its `self` person; either way appends the sign-up consents.
   */
  @Transactional()
  async createProfile(user: AuthenticatedUser, body: CreateMyProfileDto): Promise<MyProfileCreatedDto> {
    const email = normalizeEmail(user.email)
    if (!user.emailVerified || !email) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCodeEnum.EMAIL_NOT_VERIFIED,
        'Verify your e-mail address first.',
      )
    }
    const accountId = await this.accounts.sync(this.txHost.tx, user)
    const centre = this.centre()
    // Trial design §3.2 S3: neither a claim nor a new profile for a trial account outside its trial.
    this.trials.assertMayActAt(await this.trials.trialCentreOf(this.txHost.tx, user.id), user, centre.id)
    if (await this.findOwnProfile(accountId)) throw profileExists()
    const phone =
      body.phone === null
        ? null
        : { phoneE164: normalizePhone(body.phone, phoneRegionFor(centre)), phoneRaw: body.phone }
    const { termsVersion } = await this.txHost.tx.centreSite.findUniqueOrThrow({
      where: { centreId: centre.id },
      select: { termsVersion: true },
    })

    const claimable = await this.findClaimable(user)
    let profileId: string
    let deskProfileHint = false
    if (claimable) {
      // The profile lock first, so a merge of this profile either lands before (409 CUSTOMER_MERGED) or waits. Only an
      // unclaimed live row: a concurrent claim, or a merge that slipped in anyway, leaves nothing to update.
      await this.profileLock.share(this.txHost.tx, claimable.id)
      const { count } = await this.txHost.tx.customerProfile.updateMany({
        where: { id: claimable.id, userAccountId: null, ...LIVE_PROFILE },
        data: {
          userAccountId: accountId,
          language: LANGUAGES[body.language],
          updatedBy: accountId,
          ...(claimable.phoneE164 === null && phone ? phone : {}),
        },
      })
      if (count !== 1) throw profileExists()
      profileId = claimable.id
    } else {
      await this.assertEmailFree(email)
      deskProfileHint = phone !== null && (await this.findUnclaimedByPhone(phone.phoneE164))
      profileId = await this.createOwnProfile(centre, accountId, email, phone, body)
    }
    await this.consents.recordSignUp(
      { centreId: centre.id, customerProfileId: profileId },
      termsVersion,
      body.marketingConsent,
    )
    const profile = await this.txHost.tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      include: PROFILE_INCLUDE,
    })
    return this.mapper.mapProfileCreatedToDto(profile, {
      ...(await this.readAt()),
      claimed: claimable !== null,
      deskProfileHint,
    })
  }

  /** Names go to the `self` person; the e-mail is not editable here (it follows the sign-in). */
  @Transactional()
  async updateProfile(user: AuthenticatedUser, body: UpdateMyProfileDto): Promise<MyProfileDto> {
    const { profile, accountId } = await this.requireOwnProfile(user)
    const centre = this.centre()
    const phone =
      body.phone === undefined
        ? {}
        : body.phone === null
          ? { phoneE164: null, phoneRaw: null }
          : { phoneE164: normalizePhone(body.phone, phoneRegionFor(centre)), phoneRaw: body.phone }
    await this.txHost.tx.customerProfile.update({
      where: { id: profile.id },
      data: {
        ...phone,
        ...(body.language === undefined ? {} : { language: LANGUAGES[body.language] }),
        ...(body.preferredPickMode === undefined
          ? {}
          : { preferredPickMode: body.preferredPickMode === null ? null : PICK_MODES[body.preferredPickMode] }),
        ...(body.reminderEmails === undefined ? {} : { reminderEmails: body.reminderEmails }),
        updatedBy: accountId,
      },
    })
    if (body.firstName !== undefined || body.lastName !== undefined) {
      await this.txHost.tx.person.updateMany({
        where: { customerProfileId: profile.id, relation: PersonRelation.self },
        data: {
          ...(body.firstName === undefined ? {} : { firstName: body.firstName }),
          ...(body.lastName === undefined ? {} : { lastName: body.lastName }),
          updatedBy: accountId,
        },
      })
    }
    const updated = await this.txHost.tx.customerProfile.findUniqueOrThrow({
      where: { id: profile.id },
      include: PROFILE_INCLUDE,
    })
    return this.mapper.mapProfileToDto(updated, await this.readAt())
  }

  async setMarketingConsent(user: AuthenticatedUser, granted: boolean): Promise<void> {
    const { profile } = await this.requireOwnProfile(user)
    await this.consents.setMarketing({ centreId: profile.centreId, customerProfileId: profile.id }, granted)
  }

  /**
   * The customer's code (centre modules design §6.5). Written only where none stands, then read back: of two tabs, the
   * second waits on the row, writes nothing and reads the first's. A profile merged or erased between the steps gets none.
   */
  async entryCode(user: AuthenticatedUser): Promise<EntryCodeDto> {
    const { profile, accountId } = await this.requireOwnProfile(user)
    const tx = this.txHost.tx
    await tx.customerProfile.updateMany({
      where: { id: profile.id, entryToken: null, ...LIVE_PROFILE },
      data: { entryToken: randomBytes(ENTRY_TOKEN_BYTES).toString('base64url'), updatedBy: accountId },
    })
    const { entryToken } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profile.id },
      select: { entryToken: true },
    })
    if (entryToken === null) throw profileNotFound()
    return { token: entryToken }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A /me route ran without a resolved centre.')
    return centre
  }

  private async readAt(): Promise<ProfileExtra> {
    const centre = this.centre()
    const now = new Date()
    const { reminderLeadHours } = await this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId: centre.id },
      select: { reminderLeadHours: true },
    })
    return { now, today: todayIn(centre.timezone, now), reminderLeadHours, documentsOn: centre.modules.studentStatus }
  }

  private findOwnProfile(userAccountId: string): Promise<ProfileWithSelf | null> {
    return this.txHost.tx.customerProfile.findFirst({
      where: { userAccountId, ...LIVE_PROFILE },
      include: PROFILE_INCLUDE,
    })
  }

  private async requireOwnProfile(user: AuthenticatedUser): Promise<{ profile: ProfileWithSelf; accountId: string }> {
    const account = await this.txHost.tx.userAccount.findUnique({
      where: { keycloakSubject: user.id },
      select: { id: true },
    })
    const profile = account ? await this.findOwnProfile(account.id) : null
    if (!account || !profile) throw profileNotFound()
    return { profile, accountId: account.id }
  }

  /** ADR-0008: only the verified token e-mail claims, matched against `emailNormalized` — never the account mirror. */
  private async findClaimable(user: AuthenticatedUser): Promise<{ id: string; phoneE164: string | null } | null> {
    const email = normalizeEmail(user.email)
    if (!user.emailVerified || !email) return null
    return this.txHost.tx.customerProfile.findFirst({
      where: { centreId: this.centre().id, userAccountId: null, emailNormalized: email, ...LIVE_PROFILE },
      select: { id: true, phoneE164: true },
    })
  }

  private async findUnclaimedByPhone(phoneE164: string): Promise<boolean> {
    const match = await this.txHost.tx.customerProfile.findFirst({
      where: { centreId: this.centre().id, userAccountId: null, phoneE164, ...LIVE_PROFILE },
      select: { id: true },
    })
    return match !== null
  }

  /** The e-mail is held by a profile another account claimed (its sign-in e-mail has since changed). */
  private async assertEmailFree(emailNormalized: string): Promise<void> {
    const holder = await this.txHost.tx.customerProfile.findFirst({
      where: { emailNormalized, ...LIVE_PROFILE },
      select: { id: true },
    })
    if (holder) throw emailHeldElsewhere()
  }

  private async createOwnProfile(
    centre: ResolvedCentre,
    accountId: string,
    emailNormalized: string,
    phone: { phoneE164: string; phoneRaw: string } | null,
    body: CreateMyProfileDto,
  ): Promise<string> {
    try {
      const profile = await this.txHost.tx.customerProfile.create({
        data: {
          centreId: centre.id,
          userAccountId: accountId,
          emailNormalized,
          ...(phone ?? {}),
          language: LANGUAGES[body.language],
          updatedBy: accountId,
        },
        select: { id: true },
      })
      await this.txHost.tx.person.create({
        data: {
          centreId: centre.id,
          customerProfileId: profile.id,
          firstName: body.firstName,
          lastName: body.lastName,
          updatedBy: accountId,
        },
      })
      return profile.id
    } catch (err: unknown) {
      // A concurrent request won a unique: the e-mail one (another account) or (centre, account) (Review Focus 2).
      const fields = uniqueViolationFields(err)
      if (fields) throw fields.includes('email_normalized') ? emailHeldElsewhere() : profileExists()
      throw err
    }
  }

  /** Keeps the linked profile's e-mail on the verified sign-in e-mail; a clash with another profile is logged, not fatal. */
  private async syncProfileEmail(profile: ProfileWithSelf, user: AuthenticatedUser, accountId: string): Promise<void> {
    const email = normalizeEmail(user.email)
    if (!user.emailVerified || !email || profile.emailNormalized === email) return
    const clash = await this.txHost.tx.customerProfile.findFirst({
      where: { emailNormalized: email, id: { not: profile.id }, ...LIVE_PROFILE },
      select: { id: true },
    })
    if (clash) {
      this.logger.warn({
        message: 'Profile e-mail not synced: another profile at this centre has it.',
        code: 'PROFILE_EMAIL_CONFLICT',
        customerProfileId: profile.id,
      })
      return
    }
    await this.txHost.tx.customerProfile.update({
      where: { id: profile.id },
      data: { emailNormalized: email, updatedBy: accountId },
    })
  }

  /**
   * GDPR-2 (customer-data-gdpr design §5.6): a sign-in here counts as activity here, at most once per centre-local day. A
   * racing erasure wins: the update finds no live row.
   */
  private async recordActivity(profile: ProfileWithSelf): Promise<void> {
    const { timezone } = this.centre()
    const now = new Date()
    const startOfToday = instantAt(todayIn(timezone, now), 0, timezone)
    if (profile.lastActivityAt !== null && profile.lastActivityAt >= startOfToday) return
    await this.txHost.tx.customerProfile.updateMany({
      where: { id: profile.id, ...LIVE_PROFILE },
      data: { lastActivityAt: now },
    })
  }

  /**
   * "Aktivní" = signed in here with 2FA (ERD Choice 23), or as a trial's admin (trial design §3.2); password grants carry
   * no `auth_time`, so none is recorded.
   */
  private async recordStaffSignIn(staffMemberId: string, authTime: Date | null, accountId: string): Promise<void> {
    const member = await this.txHost.tx.staffMember.findUniqueOrThrow({
      where: { id: staffMemberId },
      select: { activatedAt: true, lastSignInAt: true },
    })
    const activate = member.activatedAt === null
    // Only forward: an older token (another device, a replayed session) never moves the last sign-in back.
    const signedIn = authTime !== null && (member.lastSignInAt === null || authTime > member.lastSignInAt)
    if (!activate && !signedIn) return
    await this.txHost.tx.staffMember.update({
      where: { id: staffMemberId },
      data: {
        ...(activate ? { activatedAt: new Date() } : {}),
        ...(signedIn ? { lastSignInAt: authTime } : {}),
        updatedBy: accountId,
      },
    })
  }
}
