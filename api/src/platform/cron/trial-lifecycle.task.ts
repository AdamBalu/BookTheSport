import { Injectable } from '@nestjs/common'

import { CentreKind, CentreStatus, Prisma, TrialStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { AppConfigService } from '../../config/app-config.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { StaffService } from '../../staff/staff.service'
import { CentreResolver } from '../../tenancy/centre-resolver.service'
import { centreWebHosts } from '../../utils/web-origin.utils'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { readCatalog } from '../snapshots/catalog'
import { deleteCentreRows } from '../snapshots/centre-rows'

/** The purge's one transaction walks every tenant table of a sample-filled centre (a few thousand rows). */
const PURGE_TX = { timeout: 60_000 }

/** The trial centre a purge may take, read under `FOR UPDATE`: its hosts and the signup that made it. */
interface DeletableTrial {
  slug: string
  customDomain: string | null
  signupSubject: string | null
}

const notDeletable = () => new Error('The centre is not a deletable trial.')

const errorName = (err: unknown): string => (err instanceof Error ? err.name : 'unknown')

/**
 * Trial design §4.2–4.3 (PLT-5), hourly. Expire: a live trial past `trialExpiresAt` is suspended (the PLT-2 mechanism;
 * `CentreGuard` already answered it as suspended) and its accounts are signed out. Purge: a suspended trial past its
 * expiry plus `TRIAL_PURGE_GRACE_DAYS`, or one whose signup failed (no grace), loses everything: its Keycloak accounts
 * and web hosts, every row of every tenant table, its append-only history (through the definer function), its trial
 * accounts, the centre and the signup row, then its files. The deletable guard is read here under `FOR UPDATE` and
 * again by the definer function in the database, so a real centre can never pass (S10). Each centre is on its own: a
 * failure is logged and the others go on, and the run then exits non-zero so the scheduler shows it and the next run
 * retries; every step is idempotent. Both lists are read once at the start, so a trial this run suspends is purged by a
 * later run. Logs carry ids and codes only, never a name or an address. Run by `src/cron/trial-lifecycle.ts`.
 */
@Injectable()
export class TrialLifecycleTask {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly staff: StaffService,
    private readonly audit: AuditService,
    private readonly resolver: CentreResolver,
    private readonly documents: DocumentBytes,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  async run(): Promise<void> {
    const grace = this.config.trialLimits.purgeGraceDays
    const { expiring, purgeable, failedSignups } = await this.platformDb.run(async (tx) => ({
      expiring: await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM centre
        WHERE kind = 'trial' AND status <> 'suspended' AND trial_expires_at <= now()
        ORDER BY trial_expires_at, id`,
      purgeable: await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM centre c
        WHERE ${this.deletable(grace)}
        ORDER BY c.trial_expires_at, c.id`,
      failedSignups: await tx.trialSignup.findMany({
        where: { status: TrialStatus.failed, centreId: null },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      }),
    }))
    let failed = 0
    for (const { id } of expiring) {
      try {
        await this.expire(id)
      } catch (err: unknown) {
        failed += 1
        this.logger.error({
          message: 'A trial could not be expired',
          code: 'TRIAL_EXPIRE_FAILED',
          centreId: id,
          reason: errorName(err),
        })
      }
    }
    for (const { id } of purgeable) {
      try {
        await this.purge(id)
      } catch (err: unknown) {
        failed += 1
        this.logger.errorWithCapture(
          { message: 'A trial could not be purged', code: 'TRIAL_PURGE_FAILED', centreId: id, reason: errorName(err) },
          err,
        )
      }
    }
    for (const { id } of failedSignups) {
      try {
        await this.purgeSignup(id)
      } catch (err: unknown) {
        failed += 1
        this.logger.errorWithCapture(
          { message: 'A failed trial signup could not be purged', code: 'TRIAL_PURGE_FAILED', signupId: id },
          err,
        )
      }
    }
    this.logger.log({
      message: 'Trial lifecycle done',
      code: 'TRIAL_LIFECYCLE_DONE',
      expiring: expiring.length,
      purgeable: purgeable.length,
      failedSignups: failedSignups.length,
      failed,
    })
    if (failed > 0) throw new Error(`${String(failed)} trial(s) could not be expired or purged.`)
  }

  /**
   * The one place that decides "deletable" (design §4.3 step 1), as SQL on `centre c`: a trial that is suspended and past
   * its expiry plus the grace, or whose signup failed. The definer function checks the same in the database.
   */
  private deletable(grace: number): Prisma.Sql {
    return Prisma.sql`c.kind = 'trial' AND (
      (c.status = 'suspended' AND c.trial_expires_at + make_interval(days => ${grace}::int) < now())
      OR EXISTS (SELECT 1 FROM platform_trial_signup s WHERE s.centre_id = c.id AND s.status = 'failed'))`
  }

  /** PLT-2's suspension, by the system: audited, the resolver told, then every trial account signed out. */
  private async expire(centreId: string): Promise<void> {
    const expired = await this.platformDb.run(async (tx) => {
      const [centre] = await tx.$queryRaw<{ slug: string; customDomain: string | null; status: CentreStatus }[]>`
        SELECT slug, custom_domain AS "customDomain", status::text AS status FROM centre
        WHERE id = ${centreId}::uuid AND kind = 'trial' AND status <> 'suspended' AND trial_expires_at <= now()
        FOR UPDATE`
      if (!centre) return null
      const suspendedAt = new Date()
      await tx.centre.update({ where: { id: centreId }, data: { status: CentreStatus.suspended, suspendedAt } })
      await this.audit.recordSystem(tx, {
        entityType: 'Centre',
        entityId: centreId,
        oldValues: { status: centre.status, suspendedAt: null },
        newValues: { status: CentreStatus.suspended, suspendedAt },
      })
      return { centre, subjects: await this.trialSubjects(tx, centreId) }
    })
    if (!expired) return
    // After the commit: a lookup between an earlier invalidation and the commit would cache the old status again.
    this.resolver.invalidateCentre(expired.centre)
    for (const subject of expired.subjects) await this.staff.signOutTrialAccount(subject)
    this.logger.log({ message: 'Trial expired', code: 'TRIAL_EXPIRED', centreId })
  }

  /**
   * Design §4.3, steps 1–5, for one centre. Raises for a centre that is not a deletable trial (S10), before anything is
   * touched. The first step checks the guard under its lock and marks the centre as being purged (`deletedAt`), so no
   * host resolves it and no platform admin can reactivate it any more (`setStatus` reads and writes only an unmarked
   * centre): its Keycloak accounts are deleted only after that. Every step before the transaction may repeat; the
   * transaction re-checks the guard under its own lock.
   */
  async purge(centreId: string): Promise<void> {
    const grace = this.config.trialLimits.purgeGraceDays
    const marked = await this.platformDb.run(async (tx) => {
      const locked = await this.lockDeletable(tx, centreId, grace)
      if (!locked) return null
      await tx.centre.updateMany({ where: { id: centreId, deletedAt: null }, data: { deletedAt: new Date() } })
      const subjects = new Set([
        ...(await this.trialSubjects(tx, centreId)),
        ...(locked.signupSubject === null ? [] : [locked.signupSubject]),
      ])
      return { trial: locked, subjects: [...subjects] }
    })
    if (!marked) throw notDeletable()
    const { trial, subjects } = marked
    // After the commit, as for an expiry: a host lookup must not keep serving a centre being purged.
    this.resolver.invalidateCentre(trial)
    for (const subject of subjects) await this.staff.deleteTrialAccount(subject)
    const baseDomains = this.config.tenancy.centreBaseDomains.map((domain) => domain.toLowerCase())
    const hosts = centreWebHosts(trial, baseDomains)
    await this.staff.unregisterCentreWebHosts(hosts)
    const storageKeys = await this.platformDb.run(async (tx) =>
      (
        await tx.$queryRaw<{ storageKey: string }[]>`
          SELECT storage_key AS "storageKey" FROM document WHERE centre_id = ${centreId}::uuid`
      ).map(({ storageKey }) => storageKey),
    )
    await this.platformDb.run(async (tx) => {
      // The guard triggers that let a restore through let this transaction through too, for a trial centre only.
      await tx.$executeRaw`SELECT set_config('app.trial_purge', 'on', true)`
      const locked = await this.lockDeletable(tx, centreId, grace)
      if (!locked) throw notDeletable()
      await deleteCentreRows(tx, await readCatalog(tx), centreId)
      await tx.$executeRaw`SELECT app_trial_purge_append_only(${centreId}::uuid, ${grace}::int)`
      await tx.userAccount.deleteMany({ where: { trialCentreId: centreId } })
      await tx.trialSignup.deleteMany({ where: { centreId } })
      await tx.centre.delete({ where: { id: centreId } })
      // No name and no personal data: the slug is random (trial-<id>), never typed by the visitor.
      await this.audit.recordSystem(tx, {
        entityType: 'Centre',
        entityId: centreId,
        oldValues: { slug: locked.slug, kind: CentreKind.trial },
        newValues: null,
      })
    }, PURGE_TX)
    this.resolver.invalidateCentre(trial)
    await this.removeHostsAgain(hosts)
    await this.deleteFiles(storageKeys)
    this.logger.log({ message: 'Trial purged', code: 'TRIAL_PURGED', centreId })
  }

  /**
   * A signup that failed before its centre existed: only its Keycloak user, if one was made, and the row. With no subject
   * recorded (Keycloak answered too late, or the subject could not be saved), the user is looked up by its username,
   * `<slug token>@TRIAL_ACCOUNT_EMAIL_DOMAIN`: while this row holds the token, no other signup can hold that username.
   */
  private async purgeSignup(signupId: string): Promise<void> {
    const signup = await this.platformDb.run((tx) =>
      tx.trialSignup.findFirst({
        where: { id: signupId, status: TrialStatus.failed, centreId: null },
        select: { keycloakSubject: true, slugToken: true },
      }),
    )
    if (!signup) return
    if (signup.keycloakSubject !== null) await this.staff.deleteTrialAccount(signup.keycloakSubject)
    else await this.staff.deleteTrialAccountByEmail(`${signup.slugToken}@${this.config.trials.accountEmailDomain}`)
    await this.platformDb.run((tx) =>
      tx.trialSignup.deleteMany({ where: { id: signupId, status: TrialStatus.failed, centreId: null } }),
    )
    this.logger.log({ message: 'Failed trial signup purged', code: 'TRIAL_PURGED', signupId })
  }

  private async lockDeletable(tx: PlatformTx, centreId: string, grace: number): Promise<DeletableTrial | null> {
    const [trial] = await tx.$queryRaw<DeletableTrial[]>`
      SELECT c.slug, c.custom_domain AS "customDomain",
        (SELECT s.keycloak_subject FROM platform_trial_signup s WHERE s.centre_id = c.id) AS "signupSubject"
      FROM centre c
      WHERE c.id = ${centreId}::uuid AND ${this.deletable(grace)}
      FOR UPDATE OF c`
    return trial ?? null
  }

  private async trialSubjects(tx: PlatformTx, centreId: string): Promise<string[]> {
    const accounts = await tx.userAccount.findMany({
      where: { trialCentreId: centreId },
      select: { keycloakSubject: true },
      orderBy: { keycloakSubject: 'asc' },
    })
    return accounts.map(({ keycloakSubject }) => keycloakSubject)
  }

  /**
   * Best effort after the commit: a `WebHostsEnsureTask` run that read the centre before it was gone may have put its
   * hosts back since the first removal. With the centre gone, no later run adds them again.
   */
  private async removeHostsAgain(hosts: string[]): Promise<void> {
    try {
      await this.staff.unregisterCentreWebHosts(hosts)
    } catch (err: unknown) {
      this.logger.warn({
        message: 'A purged trial host may be left.',
        code: 'TRIAL_HOSTS_LEFT',
        reason: errorName(err),
      })
    }
  }

  /** Best effort after the commit, as a restore does: a file left behind is unreachable (its row is gone), never wrong. */
  private async deleteFiles(storageKeys: string[]): Promise<void> {
    for (const storageKey of storageKeys) {
      try {
        await this.documents.delete(storageKey)
      } catch (err: unknown) {
        this.logger.warn({
          message: 'A purged trial file was not deleted.',
          code: 'TRIAL_FILE_LEFT',
          reason: errorName(err),
        })
      }
    }
  }
}
