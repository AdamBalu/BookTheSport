import { HttpException, HttpStatus, Injectable } from '@nestjs/common'

import { KeycloakUserEraser } from '../../apis/keycloak-admin/keycloak-user.eraser'
import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { DocumentService } from '../../documents/document.service'
import { AccountStep, isErasurePending, UserAccountService } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { RECENT_AUTH_MS } from '../config'
import { TenantTx } from '../personal-data.port'
import { ErasurePreviewDto, ErasureResultDto } from './erasure.dto'
import { LoginOutcomeEnum } from './erasure.enum'
import { ErasureMapper } from './erasure.mapper'
import { ProfileErasureService } from './profile-erasure.service'

const PLATFORM_ADMIN_ROLE = 'platform_admin'

type AccountErasureStep = 'request' | 'strip' | 'erased' | 'remove'

/** "Delete everywhere" before its request is accepted: the blockers count again, under each centre's locks. */
const RECHECKED = { kind: 'everywhere', recheck: true } as const

interface AccountErasureState {
  /** The centres with a live profile linked to this account. */
  centreIds: string[]
  activeStaff: boolean
}

const profileNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.PROFILE_NOT_FOUND, 'You have no profile at this centre yet.')
const erasurePending = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.ACCOUNT_ERASURE_PENDING, 'This account is being deleted.')

const stateOf = async (tx: TenantTx, accountId: string): Promise<AccountErasureState> => {
  const [state] = await tx.$queryRaw<AccountErasureState[]>`
    SELECT centre_ids::text[] AS "centreIds", active_staff AS "activeStaff"
    FROM app_account_erasure_state(${accountId}::uuid)`
  if (!state) throw new Error('app_account_erasure_state returned no row.')
  return state
}

const mark = async (tx: TenantTx, accountId: string, step: AccountErasureStep): Promise<void> => {
  await tx.$executeRaw`SELECT app_account_erasure(${accountId}::uuid, ${step})`
}

const linkedProfileId = async (tx: TenantTx, accountId: string, centreId: string): Promise<string | null> => {
  const profile = await tx.customerProfile.findFirst({
    where: { userAccountId: accountId, centreId, ...LIVE_PROFILE },
    select: { id: true },
  })
  return profile?.id ?? null
}

/**
 * GDPR-4 (customer-data-gdpr design §2.4, §5.2): a customer deletes their profile here or everywhere, and the shared login
 * follows when nothing keeps it. The login's removal is a resumable state machine on the mirror: requested (sign-ins
 * refused from here), profiles erased, stripped, Keycloak user deleted, `erasedAt` set; the hourly task resumes anything
 * between and removes the row 24 h later. Keycloak is called only between database steps, never in a transaction.
 */
@Injectable()
export class AccountErasureService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly erasure: ProfileErasureService,
    private readonly accounts: UserAccountService,
    private readonly eraser: KeycloakUserEraser,
    private readonly documents: DocumentService,
    private readonly centres: CentreContextStore,
    private readonly mapper: ErasureMapper,
    private readonly logger: CustomLogger,
  ) {}

  /**
   * `GET /me/erasure-preview`. The platform role comes from the token, so the preview works with Keycloak down; the
   * delete itself reads it through the admin API.
   */
  async preview(user: AuthenticatedUser): Promise<ErasurePreviewDto> {
    const centreId = this.centreId()
    const account = await this.requireCaller(user)
    if (account.erasureRequestedAt !== null) throw erasurePending()
    const state = await this.here((tx) => stateOf(tx, account.id))
    const others = state.centreIds.filter((id) => id !== centreId)
    const here = await this.previewAt(account.id, centreId)
    if (!here) throw profileNotFound()
    const elsewhere = []
    for (const id of others) {
      const preview = await this.previewAt(account.id, id)
      if (preview) elsewhere.push(preview)
    }
    elsewhere.sort((a, b) => a.centreName.localeCompare(b.centreName))
    const kept = state.activeStaff
      ? LoginOutcomeEnum.KEPT_STAFF
      : user.roles.includes(PLATFORM_ADMIN_ROLE)
        ? LoginOutcomeEnum.KEPT_PLATFORM_ADMIN
        : LoginOutcomeEnum.REMOVED
    return {
      reauthRequired: !this.isRecent(user),
      centres: [
        this.mapper.mapCentrePreviewToDto(here, { current: true }),
        ...elsewhere.map((preview) => this.mapper.mapCentrePreviewToDto(preview, { current: false })),
      ],
      loginAfterThisCentre: others.length > 0 ? LoginOutcomeEnum.KEPT_OTHER_PROFILES : kept,
      loginAfterEverywhere: kept,
    }
  }

  /**
   * `DELETE /me/profile`. The Keycloak check comes first and only when the login would go: its failure answers 503 with
   * nothing changed. The request and the erasure then commit together under the account's row lock, taken by the sync,
   * so a refusal under the profile lock leaves no request behind and onboarding elsewhere cannot slip in between.
   */
  async eraseCentre(user: AuthenticatedUser): Promise<ErasureResultDto> {
    this.assertRecent(user)
    const centreId = this.centreId()
    const account = await this.requireCaller(user)
    if (account.erasureRequestedAt !== null) return this.settle(this.here, account.id)
    const { profileId, state } = await this.here(async (tx) => ({
      profileId: await linkedProfileId(tx, account.id, centreId),
      state: await stateOf(tx, account.id),
    }))
    if (!profileId) throw profileNotFound()
    const isLast = (current: AccountErasureState): boolean =>
      !current.activeStaff && current.centreIds.every((id) => id === centreId)
    const loginGoes = isLast(state) && !(await this.eraser.isProtected(account.keycloakSubject))
    const committed = await this.here(async (tx) => {
      await this.accounts.sync(tx, user)
      const requested = loginGoes && isLast(await stateOf(tx, account.id))
      if (requested) await mark(tx, account.id, 'request')
      const erased = await this.erasure.erase(tx, profileId, { kind: 'customer' }, new Date())
      return { requested, storageKeys: erased?.storageKeys ?? [] }
    }).catch((err: unknown) => {
      // A double click that lost the race: the first one is finishing this.
      if (isErasurePending(err)) return null
      throw err
    })
    if (!committed) return this.settle(this.here, account.id)
    await this.documents.removeFiles(committed.storageKeys)
    if (committed.requested) return this.settle(this.here, account.id)
    const { outcome, pending } = await this.applyLoginRule(this.here, account.id, account.keycloakSubject)
    return this.mapper.mapResultToDto(outcome, { pending })
  }

  /**
   * `DELETE /me/account`. Every centre refuses or nothing changes (design §13.10). Then each centre checks again under its
   * locks, because a balance or a booking can arrive between the check and the erasure (credit design §8.3), and a refusal
   * there answers as the first check does. This centre goes last, with the request in its transaction: a refusal leaves no
   * request behind, and once it commits the request was accepted, so anything left finishes in the background.
   */
  async eraseEverywhere(user: AuthenticatedUser): Promise<ErasureResultDto> {
    this.assertRecent(user)
    const centreId = this.centreId()
    const account = await this.requireCaller(user)
    if (account.erasureRequestedAt !== null) return this.settle(this.here, account.id)
    const state = await this.here((tx) => stateOf(tx, account.id))
    if (!state.centreIds.includes(centreId)) throw profileNotFound()
    const kept = state.activeStaff
      ? LoginOutcomeEnum.KEPT_STAFF
      : (await this.eraser.isProtected(account.keycloakSubject))
        ? LoginOutcomeEnum.KEPT_PLATFORM_ADMIN
        : null
    await this.assertNothingRefuses(account.id, state.centreIds)
    // This centre last: if another step fails, a retry here still finds a profile to start from.
    await this.eraseProfiles(
      account.id,
      state.centreIds.filter((id) => id !== centreId),
      RECHECKED,
    )
    const storageKeys = await this.here(async (tx) => {
      const profileId = await linkedProfileId(tx, account.id, centreId)
      const erased = profileId ? await this.erasure.erase(tx, profileId, RECHECKED, new Date()) : null
      if (!kept) await mark(tx, account.id, 'request')
      return erased?.storageKeys ?? []
    })
    await this.documents.removeFiles(storageKeys)
    return kept ? this.mapper.mapResultToDto(kept, { pending: false }) : this.settle(this.here, account.id)
  }

  /**
   * The login rule after a profile went by someone else's hand (the staff route, the job, a restore). A Keycloak failure
   * on the role check leaves the login requested, so the hourly task decides again (design §2.4).
   */
  async afterProfileErased(step: AccountStep, accountId: string): Promise<LoginOutcomeEnum> {
    const account = await step((tx) =>
      tx.userAccount.findUnique({ where: { id: accountId }, select: { keycloakSubject: true, erasedAt: true } }),
    )
    // Already gone, as for a mirror a restore brought back: Keycloak has nothing to say about it.
    if (account?.erasedAt !== null) return LoginOutcomeEnum.REMOVED
    return (await this.applyLoginRule(step, accountId, account.keycloakSubject)).outcome
  }

  /** `afterProfileErased` for a caller whose answer must not depend on the login (the staff route, XC-3). */
  async afterProfileErasedOrLog(step: AccountStep, accountId: string): Promise<void> {
    try {
      await this.afterProfileErased(step, accountId)
    } catch (err: unknown) {
      this.logLeftPending(accountId, err)
    }
  }

  /**
   * Steps 2 to 5 from wherever they stopped, each safe to repeat. True when the login is gone. An account that an active
   * membership or the platform role now holds is left as it is and reported, never deleted.
   */
  async resume(step: AccountStep, accountId: string): Promise<boolean> {
    const account = await step((tx) =>
      tx.userAccount.findUnique({
        where: { id: accountId },
        select: { keycloakSubject: true, erasureRequestedAt: true, erasedAt: true },
      }),
    )
    if (!account) return true
    if (account.erasedAt !== null) return true
    if (account.erasureRequestedAt === null) return false
    const state = await step((tx) => stateOf(tx, accountId))
    await this.eraseProfiles(accountId, state.centreIds)
    if (state.activeStaff || (await this.eraser.isProtected(account.keycloakSubject))) {
      this.logger.errorWithCapture({
        message: 'An account in erasure is held by a staff or platform role',
        code: 'ACCOUNT_ERASURE_HELD',
        userAccountId: accountId,
      })
      return false
    }
    await step((tx) => mark(tx, accountId, 'strip'))
    await this.eraser.delete(account.keycloakSubject)
    await step((tx) => mark(tx, accountId, 'erased'))
    return true
  }

  /** Step 6, at least 24 h after `erasedAt`: the row goes, or a deactivated membership keeps it as a nameless anchor. */
  async remove(step: AccountStep, accountId: string): Promise<boolean> {
    await step((tx) => mark(tx, accountId, 'remove'))
    return true
  }

  private async applyLoginRule(
    step: AccountStep,
    accountId: string,
    subject: string,
  ): Promise<{ outcome: LoginOutcomeEnum; pending: boolean }> {
    const state = await step((tx) => stateOf(tx, accountId))
    if (state.centreIds.length > 0) return { outcome: LoginOutcomeEnum.KEPT_OTHER_PROFILES, pending: false }
    if (state.activeStaff) return { outcome: LoginOutcomeEnum.KEPT_STAFF, pending: false }
    if (await this.isProtectedOrUnknown(subject, accountId))
      return { outcome: LoginOutcomeEnum.KEPT_PLATFORM_ADMIN, pending: false }
    await step((tx) => mark(tx, accountId, 'request'))
    const { pending } = await this.settle(step, accountId)
    return { outcome: LoginOutcomeEnum.REMOVED, pending }
  }

  /** An unreadable role is not protected here: the request is made, and `resume` reads the role again before any delete. */
  private async isProtectedOrUnknown(subject: string, accountId: string): Promise<boolean> {
    try {
      return await this.eraser.isProtected(subject)
    } catch (err: unknown) {
      this.logLeftPending(accountId, err)
      return false
    }
  }

  /** After the request nothing fails the caller: what is left is the hourly task's, and the answer says so. */
  private async settle(step: AccountStep, accountId: string): Promise<ErasureResultDto> {
    let finished = false
    try {
      finished = await this.resume(step, accountId)
    } catch (err: unknown) {
      this.logLeftPending(accountId, err)
    }
    return this.mapper.mapResultToDto(LoginOutcomeEnum.REMOVED, { pending: !finished })
  }

  /** One tenant step per centre (design §6), then that centre's bytes. Already anonymised profiles are skipped. */
  private async eraseProfiles(
    accountId: string,
    centreIds: readonly string[],
    mode: { kind: 'everywhere'; recheck?: boolean } = { kind: 'everywhere' },
  ): Promise<void> {
    for (const centreId of centreIds) {
      const storageKeys = await this.tenantDb.run(centreId, async (tx) => {
        const profileId = await linkedProfileId(tx, accountId, centreId)
        if (!profileId) return []
        const erased = await this.erasure.erase(tx, profileId, mode, new Date())
        return erased?.storageKeys ?? []
      })
      await this.documents.removeFiles(storageKeys)
    }
  }

  private previewAt(accountId: string, centreId: string) {
    return this.tenantDb.run(centreId, async (tx) => {
      const profileId = await linkedProfileId(tx, accountId, centreId)
      return profileId ? this.erasure.preview(tx, profileId, new Date()) : null
    })
  }

  /** 409 `ERASURE_BLOCKED` with `[centreName, blocker]` by pair, for every refusing centre (ADR-0014). */
  private async assertNothingRefuses(accountId: string, centreIds: readonly string[]): Promise<void> {
    const refusals: string[] = []
    for (const centreId of centreIds) {
      const preview = await this.previewAt(accountId, centreId)
      if (preview) refusals.push(...preview.blockers.flatMap((blocker) => [preview.centreName, blocker]))
    }
    if (refusals.length > 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.ERASURE_BLOCKED,
        'This customer cannot be erased yet.',
        refusals,
      )
  }

  /** The caller's mirror, never created here (`sync` would); none means no profile either. */
  private async requireCaller(user: AuthenticatedUser) {
    const account = await this.here((tx) =>
      tx.userAccount.findUnique({
        where: { keycloakSubject: user.id },
        select: { id: true, keycloakSubject: true, erasureRequestedAt: true },
      }),
    )
    if (!account) throw profileNotFound()
    return account
  }

  private isRecent(user: AuthenticatedUser): boolean {
    return user.authTime !== null && Date.now() - user.authTime.getTime() <= RECENT_AUTH_MS
  }

  /** A session left open on a shared computer must not delete a person; a password grant has no `auth_time` at all. */
  private assertRecent(user: AuthenticatedUser): void {
    if (!this.isRecent(user))
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.REAUTH_REQUIRED, 'Sign in again to delete your data.')
  }

  private logLeftPending(accountId: string, err: unknown): void {
    this.logger.warn({
      message: "The login's removal is left for the hourly task",
      code: 'ACCOUNT_ERASURE_LEFT_PENDING',
      userAccountId: accountId,
      reason: err instanceof HttpException ? err.message : 'unexpected error',
    })
  }

  private readonly here: AccountStep = (fn) => this.tenantDb.run(this.centreId(), fn)

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A /me route ran without a resolved centre.')
    return centre.id
  }
}
