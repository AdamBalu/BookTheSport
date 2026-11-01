import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import { ActorKind, Currency, Language } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { fromLocalDate, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { ANONYMISED_NAME } from '../config'
import { PERSONAL_DATA_STEPS, PersonalDataInput, PersonalDataStep, TenantTx } from '../personal-data.port'
import { clearExpiredBillingLinks } from '../retention/billing-retention'
import { ErasureBlockerEnum } from './erasure.enum'

/**
 * Who asks, which decides what refuses (design §2.3.1) and what the `CustomerErasure` entry says. `everywhere`: the
 * blocker check already passed at every centre (§2.4); `recheck` while the request is not yet accepted, so the check runs
 * again under the locks. `resume`: a re-apply after a restore, which writes no second entry.
 */
type ErasureMode =
  | { kind: 'customer' }
  | { kind: 'everywhere'; recheck?: boolean }
  | { kind: 'staff'; acceptDebt: boolean; acceptCredit: boolean; acceptPass: boolean }
  | { kind: 'inactivity' }
  | { kind: 'resume' }

interface ErasedProfile {
  /** The survivor's login, which the caller's login rule decides on after the commit; null for a walk-in. */
  accountId: string | null
  /** The deleted documents' bytes, removed by the caller after the commit. */
  storageKeys: string[]
  profileIds: string[]
}

export interface ErasurePreview {
  centreName: string
  upcomingBookings: number
  debtMinor: number
  creditMinor: number
  passMinor: number
  currency: Currency
  payoutAllowed: boolean
  blockers: ErasureBlockerEnum[]
  mergedProfiles: number
  hasLogin: boolean
}

/** Everything `erase` and `preview` read before deciding. */
interface ErasureSubject {
  centre: { id: string; name: string; currency: Currency; timezone: string; defaultLanguage: Language }
  input: PersonalDataInput
}

/** The actor of a `CustomerErasure` entry other than staff's: never an account (design §5.1). */
const ACTOR_OF: Readonly<Record<'customer' | 'everywhere' | 'inactivity', ActorKind>> = {
  customer: ActorKind.customer,
  everywhere: ActorKind.customer,
  inactivity: ActorKind.system,
}

/**
 * GDPR-1, GDPR-2, GDPR-4 (customer-data-gdpr design §2.2, §2.3, §5.1): anonymises a profile and its merged duplicates in
 * the caller's one transaction, through the personal-data steps. It changes no money row, booking status or `version`.
 * The caller does what must follow the commit: the bytes of `storageKeys` and the login rule. Keycloak is never called
 * from here.
 */
@Injectable()
export class ProfileErasureService {
  constructor(
    @Inject(PERSONAL_DATA_STEPS) private readonly steps: readonly PersonalDataStep[],
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly lock: CustomerProfileLock,
    private readonly audit: AuditService,
  ) {}

  /**
   * §2.3 steps 1–5; null when already anonymised, so a retry is safe. The profile locks stop desk writes and merges, and
   * the row lock is the one `BookingsService.hold` takes: a hold either commits first and counts as a blocker, or waits
   * and then finds the profile anonymised.
   */
  async erase(tx: TenantTx, profileId: string, mode: ErasureMode, now: Date): Promise<ErasedProfile | null> {
    const profile = await this.lockSubject(tx, profileId)
    return profile && this.eraseLocked(tx, profile, mode, now)
  }

  /**
   * The nightly job's `erase` (design §2.6, §6): `stillInactive` runs under the same locks, so a booking or a sign-in that
   * committed after the job listed this profile keeps it. Null when it did, or when already anonymised.
   */
  async eraseInactive(
    tx: TenantTx,
    profileId: string,
    now: Date,
    stillInactive: () => Promise<boolean>,
  ): Promise<ErasedProfile | null> {
    const profile = await this.lockSubject(tx, profileId)
    if (!profile || !(await stillInactive())) return null
    return this.eraseLocked(tx, profile, { kind: 'inactivity' }, now)
  }

  /** §2.3 steps 1–3: the survivor as it is under its locks; null when already anonymised. */
  private async lockSubject(tx: TenantTx, profileId: string) {
    const { id } = await this.readSurvivor(tx, profileId)
    const locked = [id, ...(await mergedProfileIds(tx, id))]
    await this.lock.exclusive(tx, locked)
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${id}::uuid FOR UPDATE`
    // A merge or another erasure may have committed while this one waited.
    const profile = await this.readSurvivor(tx, id)
    if (profile.anonymisedAt !== null) return null
    await this.lock.exclusive(
      tx,
      (await mergedProfileIds(tx, id)).filter((merged) => !locked.includes(merged)),
    )
    return profile
  }

  /** §2.3 steps 4–5. */
  private async eraseLocked(
    tx: TenantTx,
    profile: { id: string; centreId: string; userAccountId: string | null },
    mode: ErasureMode,
    now: Date,
  ): Promise<ErasedProfile> {
    const subject = await this.subjectOf(tx, profile, now)
    await this.assertAllowed(tx, subject, mode)
    const counts: Record<string, number> = {}
    for (const step of this.steps) Object.assign(counts, await step.erase(tx, subject.input))
    await this.writeEntries(tx, subject, mode, counts)
    return {
      accountId: subject.input.accountId,
      storageKeys: await this.deleteDocuments(tx, subject, now),
      profileIds: [...subject.input.profileIds],
    }
  }

  /** The counts behind the dialog, read without a lock (a stale one still refuses at `erase`). */
  async preview(tx: TenantTx, profileId: string, now: Date): Promise<ErasurePreview> {
    const profile = await this.readSurvivor(tx, profileId)
    if (profile.anonymisedAt !== null)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CUSTOMER_ANONYMISED, 'This customer was anonymised.')
    const subject = await this.subjectOf(tx, profile, now)
    const { upcomingBookings, debtMinor, creditMinor, passMinor, blockers } = await this.blockersOf(tx, subject)
    const settings = await tx.centreSettings.findUnique({
      where: { centreId: profile.centreId },
      select: { creditPayoutAllowed: true },
    })
    return {
      centreName: subject.centre.name,
      upcomingBookings,
      debtMinor,
      creditMinor,
      passMinor,
      currency: subject.centre.currency,
      payoutAllowed: settings?.creditPayoutAllowed ?? false,
      blockers,
      mergedProfiles: subject.input.profileIds.length - 1,
      hasLogin: subject.input.accountId !== null,
    }
  }

  /** 404 through the global filter when gone or foreign; a merged id → 409 `CUSTOMER_MERGED` (§2.3 step 1). */
  private async readSurvivor(tx: TenantTx, profileId: string) {
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { id: true, centreId: true, userAccountId: true, mergedIntoId: true, anonymisedAt: true },
    })
    if (profile.mergedIntoId !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_MERGED,
        'This customer was merged into another profile.',
        [profile.mergedIntoId],
      )
    return profile
  }

  private async subjectOf(
    tx: TenantTx,
    profile: { id: string; centreId: string; userAccountId: string | null },
    now: Date,
  ): Promise<ErasureSubject> {
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: profile.centreId },
      select: { id: true, name: true, currency: true, timezone: true, defaultLanguage: true },
    })
    const profileIds = [profile.id, ...(await mergedProfileIds(tx, profile.id))]
    const people = await tx.person.findMany({
      where: { customerProfileId: { in: profileIds } },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    return {
      centre,
      input: {
        profileIds,
        personIds: people.map((person) => person.id),
        accountId: profile.userAccountId,
        label: ANONYMISED_NAME[centre.defaultLanguage],
        language: centre.defaultLanguage,
        timezone: centre.timezone,
        now,
      },
    }
  }

  private async blockersOf(tx: TenantTx, { input }: ErasureSubject) {
    const fromSteps: { blocker: string; count: number }[] = []
    for (const step of this.steps) fromSteps.push(...(await step.blockers(tx, input)))
    const owed = await this.settlement.owedPastDueOf(tx, input.profileIds, input.now)
    const debtMinor = [...owed.values()].reduce((sum, minor) => sum + minor, 0)
    const countOf = (blocker: ErasureBlockerEnum) =>
      fromSteps.filter((step) => step.blocker === (blocker as string)).reduce((sum, step) => sum + step.count, 0)
    const upcomingBookings = countOf(ErasureBlockerEnum.UPCOMING_BOOKING)
    const creditMinor = countOf(ErasureBlockerEnum.CREDIT)
    const passMinor = countOf(ErasureBlockerEnum.PASS)
    const blockers: ErasureBlockerEnum[] = [
      ...(upcomingBookings > 0 ? [ErasureBlockerEnum.UPCOMING_BOOKING] : []),
      ...(debtMinor > 0 ? [ErasureBlockerEnum.DEBT] : []),
      ...(creditMinor > 0 ? [ErasureBlockerEnum.CREDIT] : []),
      ...(countOf(ErasureBlockerEnum.PENDING_PAYMENT) > 0 ? [ErasureBlockerEnum.PENDING_PAYMENT] : []),
      ...(passMinor > 0 ? [ErasureBlockerEnum.PASS] : []),
    ]
    return { upcomingBookings, debtMinor, creditMinor, passMinor, blockers }
  }

  /** §2.3.1: 409 `ERASURE_BLOCKED` with `[centreName, blocker]` by pair (ADR-0014). */
  private async assertAllowed(tx: TenantTx, subject: ErasureSubject, mode: ErasureMode): Promise<void> {
    if (mode.kind !== 'customer' && mode.kind !== 'staff' && !(mode.kind === 'everywhere' && mode.recheck)) return
    const { blockers } = await this.blockersOf(tx, subject)
    const accepted = (blocker: ErasureBlockerEnum): boolean =>
      mode.kind === 'staff' &&
      ((mode.acceptDebt && blocker === ErasureBlockerEnum.DEBT) ||
        (mode.acceptCredit && blocker === ErasureBlockerEnum.CREDIT) ||
        (mode.acceptPass && blocker === ErasureBlockerEnum.PASS))
    const refusing = blockers.filter((blocker) => !accepted(blocker))
    if (refusing.length === 0) return
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.ERASURE_BLOCKED,
      'This customer cannot be erased yet.',
      refusing.flatMap((blocker) => [subject.centre.name, blocker]),
    )
  }

  /** One `CustomerErasure` per profile: ids, an enum and counts, never a name (design §5.1, §6). A resume writes none. */
  private async writeEntries(
    tx: TenantTx,
    { centre, input }: ErasureSubject,
    mode: ErasureMode,
    counts: Record<string, number>,
  ): Promise<void> {
    if (mode.kind === 'resume') return
    const [survivorId] = input.profileIds
    for (const entityId of input.profileIds) {
      const change = {
        entityType: 'CustomerErasure' as const,
        entityId,
        oldValues: {},
        newValues: { trigger: mode.kind, survivorId, ...(entityId === survivorId ? { counts } : {}) },
      }
      if (mode.kind === 'staff') await this.audit.record(tx, change)
      else await this.audit.recordAs(tx, centre.id, change, ACTOR_OF[mode.kind])
    }
  }

  /**
   * §2.1: every document of the subject goes, unless retained by law; a retained one keeps its link until the sweep. A
   * billing document's PDF past its retention gives up its link first, keeping the number (payments design §2.13). One
   * whose last retained day is today waits for the sweep, because the guard refuses to clear the link until tomorrow.
   */
  private async deleteDocuments(tx: TenantTx, { centre, input }: ErasureSubject, now: Date): Promise<string[]> {
    const today = fromLocalDate(todayIn(centre.timezone, now))
    await clearExpiredBillingLinks(tx, { subjectProfileId: { in: [...input.profileIds] } }, today)
    const where = {
      subjectProfileId: { in: [...input.profileIds] },
      OR: [{ retainUntil: null }, { retainUntil: { lte: today } }],
      billingDocuments: { none: {} },
    }
    const documents = await tx.document.findMany({ where, select: { storageKey: true }, orderBy: { id: 'asc' } })
    await tx.document.deleteMany({ where })
    return documents.map((document) => document.storageKey)
  }
}
