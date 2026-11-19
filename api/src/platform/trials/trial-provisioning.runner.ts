import { BeforeApplicationShutdown, Injectable } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { ActorKind, CentreKind, StaffRole, TrialSignup, TrialStatus } from '../../../generated/prisma'
import { KeycloakTrialAccounts } from '../../apis/keycloak-admin/keycloak-trial-accounts'
import { AuditService } from '../../audit/audit.service'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { UserAccountService } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { centreWebHosts } from '../../utils/web-origin.utils'
import { CentreFactory } from '../centres/centre-factory'
import { PlatformCentre } from '../centres/platform-centre.mapper'
import { PlatformDb } from '../db/platform-db.service'
import { scrubbedError } from '../snapshots/data-job.runner'
import { TrialSampleWriter } from './sample/trial-sample-writer'
import { TrialFailureEnum } from './trials.enum'
import { TrialsMapper } from './trials.mapper'

/**
 * Trial design §1.3: a signup still provisioning this long after its last write (the insert, the Keycloak subject, the
 * claim) belongs to a process that died. Counted from `updatedAt`, so a signup claimed late is not failed mid-job.
 */
const PROVISIONING_DEADLINE_MS = 5 * 60_000

/** The centre admin a trial's visitor is (trial design §3): refunds and exports on, like a console-made first admin. */
const TRIAL_ADMIN = { role: StaffRole.centre_admin, canRefund: true, canExport: true } as const

interface Claim {
  signup: TrialSignup
  keycloakSubject: string
  centre: PlatformCentre
}

/**
 * Trial design §2.4, §1.3 steps 3–7: the in-process queue of trial provisioning, `TRIAL_PROVISION_CONCURRENCY` jobs at
 * once per replica. A job claims the oldest signup that has its Keycloak account and no centre yet (`FOR UPDATE SKIP
 * LOCKED`, so replicas never take the same one) in the same step that creates its centre, so a claimed row is one
 * whose centre exists. Then, each its own step and never nested: the account mirror, the centre-admin membership, the
 * sample, the web hosts, the Keycloak account enabled (until then it cannot sign in anywhere), `ready`. A failure marks
 * the signup `failed` with its code; the purge removes what exists.
 * Every job runs in its own CLS context, never the request's. Logs carry ids and codes only.
 */
@Injectable()
export class TrialProvisioningRunner implements BeforeApplicationShutdown {
  private readonly workers = new Set<Promise<void>>()
  /** Bumped by every `kick()`: a worker that found nothing stops only when no kick came while it looked. */
  private kicks = 0

  constructor(
    private readonly cls: ClsService,
    private readonly platformDb: PlatformDb,
    private readonly tenantDb: TenantDb,
    private readonly centres: CentreFactory,
    private readonly accounts: UserAccountService,
    private readonly audit: AuditService,
    private readonly sample: TrialSampleWriter,
    private readonly keycloak: KeycloakTrialAccounts,
    private readonly mapper: TrialsMapper,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  /** Lets the jobs in flight finish before the clients disconnect. */
  beforeApplicationShutdown(): Promise<void> {
    return this.idle()
  }

  /** New work may be waiting: workers start up to the concurrency, and running ones look again before they stop. */
  kick(): void {
    this.kicks += 1
    while (this.workers.size < this.config.trials.provisionConcurrency) {
      const worker = this.cls
        .run({ ifNested: 'override' }, () => this.work())
        .catch((err: unknown) => {
          this.logger.errorWithCapture(
            { message: 'A trial provisioning worker stopped.', code: 'TRIAL_WORKER_FAILED' },
            scrubbedError(err),
          )
        })
        .finally(() => this.workers.delete(worker))
      this.workers.add(worker)
    }
  }

  /** Resolves once no job runs (also jobs started while waiting). */
  async idle(): Promise<void> {
    while (this.workers.size > 0) await Promise.allSettled([...this.workers])
  }

  /** The boot sweep (trial design §1.3): provisioning rows idle past the deadline are failed, so no cap counts them. */
  async sweep(now: Date = new Date()): Promise<number> {
    const { count } = await this.platformDb.run((tx) =>
      tx.trialSignup.updateMany({
        where: {
          status: TrialStatus.provisioning,
          updatedAt: { lt: new Date(now.getTime() - PROVISIONING_DEADLINE_MS) },
        },
        data: { status: TrialStatus.failed, failureCode: TrialFailureEnum.INTERRUPTED },
      }),
    )
    return count
  }

  private async work(): Promise<void> {
    for (;;) {
      const seen = this.kicks
      const tookOne = await this.provisionNext()
      if (!tookOne && seen === this.kicks) return
    }
  }

  /** True when a signup was taken (provisioned or failed), false when none was waiting. */
  private async provisionNext(): Promise<boolean> {
    const started = Date.now()
    const taken: { id?: string } = {}
    let claim: Claim | null
    try {
      claim = await this.claim(taken)
    } catch (err: unknown) {
      if (taken.id === undefined) throw err
      // Unmarked, it would be claimed again at once: the worker stops instead, and the boot sweep has it.
      return this.fail(taken.id, err)
    }
    if (!claim) return false
    try {
      await this.finish(claim)
      this.logger.log({
        message: 'Trial ready',
        code: 'TRIAL_READY',
        trialId: claim.signup.id,
        centreId: claim.centre.id,
        durationMs: Date.now() - started,
      })
    } catch (err: unknown) {
      await this.fail(claim.signup.id, err)
    }
    return true
  }

  /** Step 3, and the claim: the oldest waiting signup, locked, gets its centre (kind trial) in this one step. */
  private claim(taken: { id?: string }): Promise<Claim | null> {
    return this.platformDb.run(async (tx) => {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM platform_trial_signup
        WHERE status = 'provisioning' AND centre_id IS NULL AND keycloak_subject IS NOT NULL
        ORDER BY created_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED`
      if (!row) return null
      taken.id = row.id
      const signup = await tx.trialSignup.findUniqueOrThrow({ where: { id: row.id } })
      if (signup.keycloakSubject === null) throw new Error('A claimed trial signup has no Keycloak account.')
      const centre = await this.centres.create(
        tx,
        this.mapper.createTrialCentreFromSignup(signup),
        { kind: 'system' },
        {
          kind: CentreKind.trial,
          trialExpiresAt: this.mapper.trialExpiresAt(signup.createdAt, this.config.trials.lifetimeDays),
        },
      )
      await tx.trialSignup.update({ where: { id: signup.id }, data: { centreId: centre.id } })
      return { signup, keycloakSubject: signup.keycloakSubject, centre }
    })
  }

  /** Steps 4–7. */
  private async finish({ signup, keycloakSubject, centre }: Claim): Promise<void> {
    const now = new Date()
    // Step 4: the account mirror, confined to this trial (`trialCentreId`), then its centre-admin membership.
    const accountId = await this.platformDb.run(async (tx) => {
      const id = await this.accounts.syncIdentity(tx, {
        subject: keycloakSubject,
        email: this.mapper.trialUsernameOf(signup.slugToken, this.config.trials.accountEmailDomain),
        ...this.mapper.trialAdminNameOf(signup.language),
      })
      await tx.userAccount.update({ where: { id }, data: { trialCentreId: centre.id } })
      return id
    })
    await this.tenantDb.run(centre.id, async (tx) => {
      // Activated now: the visitor signs in with the password alone (no invitation, no OTP enrolment).
      const member = await tx.staffMember.create({
        data: { centreId: centre.id, userAccountId: accountId, ...TRIAL_ADMIN, activatedAt: now },
      })
      await this.audit.recordAs(
        tx,
        centre.id,
        { entityType: 'StaffMember', entityId: member.id, oldValues: null, newValues: { ...TRIAL_ADMIN } },
        ActorKind.system,
      )
    })
    // Step 5: the sample, relative to now.
    await this.sample.write(centre.id, accountId, now)
    // Step 6: the trial's hosts as the web client's redirect URIs, so the sign-in can return there.
    const baseDomains = this.config.tenancy.centreBaseDomains.map((domain) => domain.toLowerCase())
    await this.keycloak.registerWebHosts(centreWebHosts(centre, baseDomains))
    // Step 7: only now can the account sign in, confined (`trialCentreId`) and a member of its trial; then `ready`, and
    // only from `provisioning`: a signup the boot sweep failed meanwhile stays failed, and the purge takes it.
    await this.keycloak.enable(keycloakSubject)
    const { count } = await this.platformDb.run((tx) =>
      tx.trialSignup.updateMany({
        where: { id: signup.id, status: TrialStatus.provisioning },
        data: { status: TrialStatus.ready, readyAt: new Date() },
      }),
    )
    if (count === 0) throw new Error('The trial signup was no longer provisioning.')
  }

  /** True once the signup is marked failed. Never throws: one that cannot even be marked is left to the boot sweep. */
  private async fail(trialId: string, err: unknown): Promise<boolean> {
    const failureCode = err instanceof AppException ? err.code : TrialFailureEnum.PROVISIONING_FAILED
    this.logger.errorWithCapture(
      { message: 'Trial provisioning failed', code: 'TRIAL_FAILED', trialId, failureCode },
      scrubbedError(err),
    )
    try {
      await this.platformDb.run((tx) =>
        tx.trialSignup.updateMany({
          where: { id: trialId, status: TrialStatus.provisioning },
          data: { status: TrialStatus.failed, failureCode },
        }),
      )
      return true
    } catch (markErr: unknown) {
      this.logger.errorWithCapture(
        { message: 'A failed trial could not be marked failed', code: 'TRIAL_FAILED_UNMARKED', trialId },
        scrubbedError(markErr),
      )
      return false
    }
  }
}
