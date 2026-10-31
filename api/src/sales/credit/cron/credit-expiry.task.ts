import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  ActorKind,
  CentreStatus,
  Language,
  LedgerTransactionKind,
  NotificationKind,
  OutboxStatus,
  Prisma,
} from '../../../../generated/prisma'
import { LocalDate, localPartsOf, todayIn } from '../../../catalogue/availability/local-time'
import { LIVE_PROFILE } from '../../../customer/live-profile'
import { CustomLogger } from '../../../logging/logger.service'
import { outboxRow } from '../../../notifications/outbox'
import { ExtendedPrismaClient } from '../../../prisma/prisma.client'
import { TenantDb } from '../../../tenancy/tenant-db.service'
import { creditExpiryEntries, postLedger } from '../../ledger/posting'
import type { TenantTx } from '../../settlement/settlement.port'
import { CreditService } from '../credit.service'
import { creditAnchors, expiryDateOf } from '../credit-anchor'
import { expiresOn, expiryAction } from '../credit-rules'

/** Credit design §2.8: what one run of one centre may do, warnings and expiries together. */
const ACTIONS_PER_RUN = 500
const ACCOUNTS_PER_PAGE = 500

const KIND = NotificationKind.credit_expiry_warning

interface Centre {
  id: string
  timezone: string
}

interface AccountRow {
  accountId: string
  profileId: string
  language: Language
  balanceMinor: bigint
}

/** One step of the walk: what it wrote, what is due to lapse, and where the next step starts. */
interface Page {
  warned: number
  due: string[]
  acted: number
  next: string | null
}

const NOTHING: Page = { warned: 0, due: [], acted: 0, next: null }

const warningKey = (profileId: string, lastDay: LocalDate): string => [KIND, profileId, lastDay].join(':')

/** A sent row, as the centre-local day it went out; any other row proves nothing (credit design §2.8). */
const warningOf = (
  row: { status: OutboxStatus; sentAt: Date | null } | undefined,
  timezone: string,
): { sentOn: LocalDate | null } | null => {
  if (row === undefined) return null
  return { sentOn: row.status === OutboxStatus.sent && row.sentAt ? localPartsOf(row.sentAt, timezone).date : null }
}

/**
 * CRD-5 (credit design §2.8): writes the warning that a balance will lapse, and lapses it only on a warning really sent at
 * least 30 days ago for the current date, so no path posts on a date alone. Active centres with a rule only: a suspended
 * one waits. Each step is its own `TenantDb.run`, a lapse its own transaction under the credit lock, which reads anchor
 * and balance again, so a top-up in the same moment wins. A centre takes at most 500 actions per run; an account acted on
 * needs nothing the next night, so the walk then passes it and reaches the rest with no stored cursor. A centre that fails
 * is logged by id and skipped, and the run then fails at the end. Not an audit entry: nobody did it, and the ledger holds
 * `actorKind: system`. Run daily by `src/cron/credit-expiry.ts`.
 */
@Injectable()
export class CreditExpiryTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly credit: CreditService,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date(), actionsPerRun: number = ACTIONS_PER_RUN): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active },
      select: { id: true, timezone: true },
      orderBy: { slug: 'asc' },
    })
    let warned = 0
    let expired = 0
    const failed: string[] = []
    for (const centre of centres) {
      try {
        const tally = await this.walk(centre, now, actionsPerRun)
        warned += tally.warned
        expired += tally.expired
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(centre.id)
        this.logger.error({
          message: 'Credit expiry of a centre could not be processed',
          code: 'CREDIT_EXPIRY_FAILED',
          centreId: centre.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Credit expiry processed',
      code: 'CREDIT_EXPIRY_DONE',
      centres: centres.length,
      warned,
      expired,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0) throw new Error(`Credit expiry failed in ${String(failed.length)} centre(s).`)
  }

  private async walk(centre: Centre, now: Date, actions: number): Promise<{ warned: number; expired: number }> {
    let warned = 0
    let expired = 0
    let room = actions
    let after: string | null = null
    do {
      const from: string | null = after
      const page: Page = await this.tenantDb.run(centre.id, (tx) => this.page(tx, centre, now, from, room))
      warned += page.warned
      for (const profileId of page.due) {
        const lapsed = await this.tenantDb.run(centre.id, (tx) => this.lapse(tx, centre, now, profileId))
        if (lapsed) expired += 1
      }
      room -= page.acted
      after = page.next
    } while (after !== null && room > 0)
    return { warned, expired }
  }

  /** One page of positive balances by account id, in a fixed number of reads: writes the warnings, names what is due. */
  private async page(tx: TenantTx, centre: Centre, now: Date, after: string | null, room: number): Promise<Page> {
    const { expiryMonths: months } = await this.credit.rules(tx)
    if (months === null) return NOTHING
    const accounts = await this.positiveAccounts(tx, after)
    const anchors = await creditAnchors(
      tx,
      accounts.map(({ profileId }) => profileId),
    )
    const dated = accounts.flatMap((account) => {
      const anchor = anchors.get(account.profileId) ?? null
      if (anchor === null) return []
      return [{ ...account, lastDay: expiresOn(localPartsOf(anchor, centre.timezone).date, months) }]
    })
    const warnings = await this.warningsOf(
      tx,
      dated.map(({ profileId, lastDay }) => warningKey(profileId, lastDay)),
    )
    const today = todayIn(centre.timezone, now)
    const acting = dated
      .map((account) => {
        const warning = warningOf(warnings.get(warningKey(account.profileId, account.lastDay)), centre.timezone)
        return { ...account, action: expiryAction({ today, expiresOn: account.lastDay, warning }) }
      })
      .filter(({ action }) => action !== 'none')
      .slice(0, room)
    const { count: warned } = await tx.notificationOutbox.createMany({
      data: acting
        .filter(({ action }) => action === 'warn')
        .map(({ profileId, language, lastDay, balanceMinor }) =>
          outboxRow({
            centreId: centre.id,
            recipientProfileId: profileId,
            language,
            kind: KIND,
            dedupeIds: [profileId, lastDay],
            payload: { expiresOn: lastDay, balanceMinor: Number(balanceMinor) },
            sendAfter: now,
          }),
        ),
      skipDuplicates: true,
    })
    return {
      warned,
      due: acting.filter(({ action }) => action === 'expire').map(({ profileId }) => profileId),
      acted: acting.length,
      next: accounts.length === ACCOUNTS_PER_PAGE ? (accounts.at(-1)?.accountId ?? null) : null,
    }
  }

  /**
   * In one transaction: the lock, everything read again, `credit_expiry` for what is available. A reserved amount stays; if
   * its payment fails, the residue lapses at the next pass (credit design §2.8).
   */
  private async lapse(tx: TenantTx, centre: Centre, now: Date, profileId: string): Promise<boolean> {
    await this.credit.lock(tx, profileId)
    const live = await tx.customerProfile.findFirst({
      where: { id: profileId, ...LIVE_PROFILE, deletedAt: null, emailNormalized: { not: null } },
      select: { id: true },
    })
    if (live === null) return false
    const { expiryMonths: months } = await this.credit.rules(tx)
    const lastDay = await expiryDateOf(tx, profileId, { months, timezone: centre.timezone })
    if (lastDay === null) return false
    const key = warningKey(profileId, lastDay)
    const warning = warningOf((await this.warningsOf(tx, [key])).get(key), centre.timezone)
    if (expiryAction({ today: todayIn(centre.timezone, now), expiresOn: lastDay, warning }) !== 'expire') return false
    const amountMinor = await this.credit.available(tx, profileId, now)
    const posted = await postLedger(tx, {
      kind: LedgerTransactionKind.credit_expiry,
      actor: { kind: ActorKind.system, staffId: null },
      occurredAt: now,
      entries: creditExpiryEntries(profileId, amountMinor),
    })
    return posted !== null
  }

  /** A person with no e-mail is never warned, so never expired (Q4). Anonymised, merged and deleted profiles are left. */
  private positiveAccounts(tx: TenantTx, after: string | null): Promise<AccountRow[]> {
    const from = after === null ? Prisma.empty : Prisma.sql`AND a.id > ${after}::uuid`
    return tx.$queryRaw<AccountRow[]>`
      SELECT a.id AS "accountId", p.id AS "profileId", p.language,
        (0 - SUM(e.amount_minor))::bigint AS "balanceMinor"
      FROM ledger_account a
        JOIN customer_profile p ON p.centre_id = a.centre_id AND p.id = a.customer_profile_id
        JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
      WHERE a.centre_id = app_current_centre_id() AND a.kind = 'customer_credit'
        AND p.merged_into_id IS NULL AND p.anonymised_at IS NULL AND p.deleted_at IS NULL
        AND p.email_normalized IS NOT NULL ${from}
      GROUP BY a.id, p.id, p.language
      HAVING SUM(e.amount_minor) < 0
      ORDER BY a.id
      LIMIT ${ACCOUNTS_PER_PAGE}`
  }

  private async warningsOf(tx: TenantTx, keys: readonly string[]) {
    const rows = await tx.notificationOutbox.findMany({
      where: { dedupeKey: { in: [...keys] } },
      select: { dedupeKey: true, status: true, sentAt: true },
    })
    return new Map(rows.map(({ dedupeKey, ...row }) => [dedupeKey, row]))
  }
}
