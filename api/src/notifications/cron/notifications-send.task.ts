import { Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreKind, CentreStatus, NotificationOutcome, OutboxStatus } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreModuleSet, MODULE_COLUMNS_SELECT, moduleSetOf } from '../../tenancy/centre-modules'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { composeMail } from '../mail/compose-mail'
import { MAIL_SENDER, MailMessage, MailSender } from '../mail/mail-sender.port'
import { mailPaletteOf, renderMail } from '../mail/render-mail'
import { classifySmtpError, smtpResponseCode } from '../mail/smtp-error'
import { MailCentreReader } from '../mail-centre.reader'
import { mailStopped } from '../mail-stops'
import { MailCentre, MailContent, NOTIFICATION_SOURCES, NotificationSource } from '../notification-source.port'
import {
  afterTemporaryFailure,
  claimBatch,
  ClaimedRow,
  deferClaimed,
  leaseLapsed,
  releaseClaimed,
  settle,
  SettleResult,
} from '../outbox-claims'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

const BATCH_SIZE = 20
const RUN_BUDGET_MS = 50_000
/** Design §2.3: measured from `createdAt`, because retries push `sendAfter` forward and an outage must still age out. */
const TOO_LATE_MS = 48 * 60 * 60_000

interface Tally {
  sent: number
  skipped: number
  retried: number
  deferred: number
  failed: number
}

/** What the read step of a row decided: it ended there, it waits, or this goes out. */
type Prepared =
  { result: SettleResult } | { deferred: true } | { to: string; content: MailContent; files: readonly StoredFile[] }

/** A file a mail attaches: its row was read in the transaction, its bytes are read after it. */
interface StoredFile {
  filename: string
  contentType: string
  storageKey: string
}

/** The only failure details a log line may carry (design §6). */
interface FailureDetail {
  responseCode?: number | null
  reason?: string
}

const errorName = (err: unknown): string => (err instanceof Error ? err.name : 'unknown')

/**
 * Design §5 (ADR-0057, ADR draft A): the send worker, every minute. Round-robin over the active centres, one batch per
 * turn, so a busy centre cannot starve the others. Each step is its own `TenantDb.run`, so RLS is the centre filter,
 * and SMTP is never inside a transaction (ADR-0010). Every attempt re-reads the address and the content, so a retry
 * cannot state an old fact. Sending is at-least-once: a crash between the server's accept and the `sent` write repeats
 * the e-mail with the same `Message-ID`. Logs hold ids, codes and error names only, never an address, a subject, a
 * token or a mail server's words (§6). Run by `src/cron/notifications-send.ts`.
 */
@Injectable()
export class NotificationsSendTask {
  private readonly sources: ReadonlyMap<string, NotificationSource>

  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly centres: MailCentreReader,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
    private readonly documents: DocumentBytes,
    @Inject(MAIL_SENDER) private readonly sender: MailSender,
    @Inject(NOTIFICATION_SOURCES) sources: readonly NotificationSource[],
  ) {
    this.sources = new Map(sources.flatMap((source) => source.kinds.map((kind) => [kind, source] as const)))
  }

  async run(now: Date = new Date()): Promise<void> {
    const startedAt = Date.now()
    const withinBudget = () => Date.now() - startedAt < RUN_BUDGET_MS
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active },
      select: { id: true, kind: true, ...MODULE_COLUMNS_SELECT },
      orderBy: { slug: 'asc' },
    })
    const tally: Tally = { sent: 0, skipped: 0, retried: 0, deferred: 0, failed: 0 }
    let failedCentres = 0
    let unavailable = false
    let queue: readonly (typeof centres)[number][] = centres
    while (queue.length > 0 && !unavailable && withinBudget()) {
      const stillBusy: (typeof centres)[number][] = []
      for (const queued of queue) {
        if (unavailable || !withinBudget()) break
        const centreId = queued.id
        try {
          const turn =
            queued.kind === CentreKind.trial
              ? await this.suppressTurn(centreId, now, tally)
              : await this.turn(centreId, moduleSetOf(queued), now, tally)
          unavailable = turn === 'unavailable'
          if (turn === 'more') stillBusy.push(queued)
        } catch (err: unknown) {
          // One centre's failure never stops the others. Its claimed rows come back by lease.
          failedCentres += 1
          this.logger.error({
            message: 'Notifications of a centre could not be processed',
            code: 'NOTIFICATIONS_CENTRE_FAILED',
            centreId,
            reason: errorName(err),
          })
        }
      }
      queue = stillBusy
    }
    this.logger.log({
      message: 'Notifications processed',
      code: 'NOTIFICATIONS_SENT',
      centres: centres.length,
      ...tally,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (unavailable) throw new Error('The mail server is unavailable.')
    if (failedCentres > 0) throw new Error(`Notifications failed in ${String(failedCentres)} centre(s).`)
  }

  /** One batch of one centre. `more` when the batch was full: the centre gets another turn. */
  private async turn(
    centreId: string,
    modules: CentreModuleSet,
    now: Date,
    tally: Tally,
  ): Promise<'done' | 'more' | 'unavailable'> {
    const exhausted = await this.tenantDb.run(centreId, (tx) => leaseLapsed(tx, now))
    for (const row of exhausted)
      this.record(centreId, row, { status: OutboxStatus.failed, outcome: NotificationOutcome.retries_exhausted }, tally)
    const { rows, centre } = await this.tenantDb.run(centreId, async (tx) => ({
      rows: await claimBatch(tx, now, BATCH_SIZE),
      centre: await this.centres.read(tx, centreId),
    }))
    for (const [index, row] of rows.entries()) {
      if (mailStopped(row.kind, modules)) {
        const stale = { status: OutboxStatus.skipped, outcome: NotificationOutcome.stale } as const
        await this.settleAndRecord(centreId, row, stale, now, tally)
        continue
      }
      if (await this.sendRow(centre, row, now, tally)) {
        const rest = rows.slice(index).map(({ id }) => id)
        await this.tenantDb.run(centreId, (tx) => releaseClaimed(tx, rest, now))
        return 'unavailable'
      }
    }
    return rows.length === BATCH_SIZE ? 'more' : 'done'
  }

  /**
   * Trial design §6 S4: a trial centre sends no e-mail at all, so it can never relay mail to the addresses its anonymous
   * admin types in. Every due row ends `skipped` with `suppressed`, nothing is read and nothing goes to the mail server.
   */
  private async suppressTurn(centreId: string, now: Date, tally: Tally): Promise<'done' | 'more'> {
    const suppressed = { status: OutboxStatus.skipped, outcome: NotificationOutcome.suppressed } as const
    const rows = await this.tenantDb.run(centreId, async (tx) => {
      const claimed = await claimBatch(tx, now, BATCH_SIZE)
      for (const row of claimed) await settle(tx, row.id, suppressed, now)
      return claimed
    })
    for (const row of rows) this.record(centreId, row, suppressed, tally)
    return rows.length === BATCH_SIZE ? 'more' : 'done'
  }

  /** One attempt at one row (design §5.1). Returns true when the mail server is unavailable and the run must stop. */
  private async sendRow(centre: MailCentre, row: ClaimedRow, now: Date, tally: Tally): Promise<boolean> {
    let message: MailMessage
    try {
      const prepared = await this.tenantDb.run(centre.id, (tx) => this.prepare(tx, centre, row, now))
      if ('result' in prepared) {
        this.record(centre.id, row, prepared.result, tally)
        return false
      }
      if ('deferred' in prepared) {
        tally.deferred += 1
        return false
      }
      message = composeMail({
        row,
        to: prepared.to,
        centre,
        content: prepared.content,
        rendered: await renderMail(prepared.content, centre, mailPaletteOf(centre.look), row.language),
        files: await this.readFiles(prepared.files),
        fromAddress: this.config.mail.from,
      })
    } catch (err: unknown) {
      // A bug while loading or rendering retries like a temporary failure: one broken row never holds back the rest.
      const retry = afterTemporaryFailure(row.attempts, now)
      await this.settleAndRecord(centre.id, row, retry, now, tally, { reason: errorName(err) })
      return false
    }
    try {
      await this.sender.send(message)
    } catch (err: unknown) {
      const errorClass = classifySmtpError(err)
      if (errorClass === 'unavailable') return true
      const result: SettleResult =
        errorClass === 'rejected'
          ? { status: OutboxStatus.failed, outcome: NotificationOutcome.rejected }
          : afterTemporaryFailure(row.attempts, now)
      await this.settleAndRecord(centre.id, row, result, now, tally, { responseCode: smtpResponseCode(err) })
      return false
    }
    await this.settleAndRecord(centre.id, row, { status: OutboxStatus.sent }, now, tally)
    return false
  }

  /** §2.3's general checks, §2.4's recipient, the source. A row that ends here is written here. */
  private async prepare(tx: TenantTx, centre: MailCentre, row: ClaimedRow, now: Date): Promise<Prepared> {
    const end = async (result: SettleResult): Promise<Prepared> => {
      await settle(tx, row.id, result, now)
      return { result }
    }
    if (now.getTime() - row.createdAt.getTime() > TOO_LATE_MS)
      return end({ status: OutboxStatus.skipped, outcome: NotificationOutcome.too_late })
    const to = await this.addressOf(tx, row.recipientProfileId)
    if (to === null) return end({ status: OutboxStatus.skipped, outcome: NotificationOutcome.no_address })
    const source = this.sources.get(row.kind)
    if (!source) return end({ status: OutboxStatus.failed, outcome: NotificationOutcome.no_source })
    const content = await source.load(tx, row, centre, now)
    if (content === null) return end({ status: OutboxStatus.skipped, outcome: NotificationOutcome.stale })
    if ('deferUntil' in content) {
      await deferClaimed(tx, row.id, content.deferUntil)
      return { deferred: true }
    }
    return { to, content, files: await this.filesOf(tx, content) }
  }

  /** A mail's stored files. One that is gone fails the attempt, so the mail never goes out without it (§2.13). */
  private async filesOf(tx: TenantTx, { documents }: MailContent): Promise<StoredFile[]> {
    if (documents.length === 0) return []
    const rows = await tx.document.findMany({
      where: { id: { in: documents.map(({ documentId }) => documentId) } },
      select: { id: true, storageKey: true, contentType: true },
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    return documents.map(({ documentId, filename }) => {
      const row = byId.get(documentId)
      if (!row) throw new Error('A document of a mail is gone.')
      return { filename, contentType: row.contentType, storageKey: row.storageKey }
    })
  }

  private readFiles(files: readonly StoredFile[]): Promise<MailMessage['attachments']> {
    return Promise.all(
      files.map(async ({ filename, contentType, storageKey }) => ({
        filename,
        contentType,
        content: await this.documents.read(storageKey),
      })),
    )
  }

  /** §2.4: the profile's e-mail now. A merged recipient is followed once: merge chains are flattened (ADR-0060). */
  private async addressOf(tx: TenantTx, profileId: string): Promise<string | null> {
    const select = { emailNormalized: true, mergedIntoId: true, deletedAt: true }
    const profile = await tx.customerProfile.findUnique({ where: { id: profileId }, select })
    const holder = profile?.mergedIntoId
      ? await tx.customerProfile.findUnique({ where: { id: profile.mergedIntoId }, select })
      : profile
    return holder?.deletedAt === null ? holder.emailNormalized : null
  }

  private async settleAndRecord(
    centreId: string,
    row: ClaimedRow,
    result: SettleResult,
    now: Date,
    tally: Tally,
    detail: FailureDetail = {},
  ): Promise<void> {
    await this.tenantDb.run(centreId, (tx) => settle(tx, row.id, result, now))
    this.record(centreId, row, result, tally, detail)
  }

  /** Counts the result; a failure or a retry also gets its log line. A skip does not: it is expected and has its row. */
  private record(
    centreId: string,
    row: Pick<ClaimedRow, 'id' | 'kind'>,
    result: SettleResult,
    tally: Tally,
    { responseCode = null, reason }: FailureDetail = {},
  ): void {
    if (result.status === OutboxStatus.sent) tally.sent += 1
    if (result.status === OutboxStatus.skipped) tally.skipped += 1
    if (result.status === OutboxStatus.pending) tally.retried += 1
    if (result.status === OutboxStatus.failed) tally.failed += 1
    if (result.status !== OutboxStatus.pending && result.status !== OutboxStatus.failed) return
    // `logger.error`, not `errorWithCapture`: Sentry would carry the server's message (§6).
    this.logger.error({
      message: 'A notification could not be sent',
      code: 'NOTIFICATION_FAILED',
      centreId,
      outboxId: row.id,
      kind: row.kind,
      outcome: result.status === OutboxStatus.failed ? result.outcome : null,
      responseCode,
      ...(reason === undefined ? {} : { reason }),
    })
  }
}
