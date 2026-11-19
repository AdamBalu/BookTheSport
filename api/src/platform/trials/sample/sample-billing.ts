import {
  BillingDocument,
  BillingDocumentKind,
  Country,
  NotificationKind,
  NotificationOutcome,
  NumberSeries,
  OutboxStatus,
  PaymentProvider,
} from '../../../../generated/prisma'
import { outboxRow } from '../../../notifications/outbox'
import { BillingService } from '../../../sales/billing/billing.service'
import { localYearOf } from '../../../sales/billing/default-number-series'
import { formatNumber } from '../../../sales/billing/number-pattern'
import { NumberSeriesService } from '../../../sales/billing/number-series.service'
import { SampleTx as Tx } from './sample-tx'

export type SeriesPlan = Readonly<Record<BillingDocumentKind, { pattern: string; first: number }>>

export interface CompanySeed {
  legalName: string
  ico: string
  dic: string
  addressLines: string[]
  country: Country
  vatPayer: boolean
}

export interface SilentMail {
  document: BillingDocument
  kind: NotificationKind
  recipientProfileId: string
}

/**
 * Hands `BillingService` the numbers in the seed's own order. A seeded document keeps its number from run to run, because
 * `clearSeededLedger` freed it; `nextNumber` only goes up, so `next` never moves the series, and `settle` does once, at the
 * end. A number a person's document holds is skipped.
 */
export class SeededNumbers {
  private readonly cursor = new Map<BillingDocumentKind, number>()
  private readonly highest = new Map<BillingDocumentKind, number>()

  constructor(
    private readonly series: readonly NumberSeries[],
    private readonly plan: SeriesPlan,
    private readonly taken: Set<string>,
  ) {
    for (const kind of Object.values(BillingDocumentKind)) this.cursor.set(kind, plan[kind].first)
  }

  startAt(kind: BillingDocumentKind, n: number): void {
    this.cursor.set(kind, n)
  }

  next(
    _tx: unknown,
    kind: BillingDocumentKind,
    issuedAt: Date,
    timezone: string,
  ): Promise<{ seriesId: string; number: string }> {
    const row = this.series.find((series) => series.kind === kind)
    if (!row) throw new Error(`The centre has no ${kind} number series.`)
    const year = localYearOf(issuedAt, timezone)
    let n = this.cursor.get(kind) ?? this.plan[kind].first
    while (this.taken.has(formatNumber(row.pattern, year, n))) n += 1
    const number = formatNumber(row.pattern, year, n)
    this.taken.add(number)
    this.cursor.set(kind, n + 1)
    this.highest.set(kind, Math.max(this.highest.get(kind) ?? 0, n))
    return Promise.resolve({ seriesId: row.id, number })
  }

  /** Where each series continues: past every number issued here, and never below where a person left it this year. */
  async settle(tx: Tx, now: Date, timezone: string): Promise<void> {
    const year = localYearOf(now, timezone)
    for (const row of this.series) {
      const reached = Math.max(this.plan[row.kind].first, (this.highest.get(row.kind) ?? 0) + 1)
      await tx.numberSeries.update({
        where: { id: row.id },
        data: year > row.year ? { year, nextNumber: reached } : { nextNumber: Math.max(row.nextNumber, reached) },
      })
    }
  }
}

/** The company, and the centre's own patterns over the default series. */
export async function seedCompanyAndSeries(
  tx: Tx,
  centreId: string,
  company: CompanySeed,
  plan: SeriesPlan,
): Promise<void> {
  await tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...company }, update: company })
  for (const kind of Object.values(BillingDocumentKind)) {
    const data = { pattern: plan[kind].pattern }
    await tx.numberSeries.update({ where: { centreId_kind: { centreId, kind } }, data })
  }
}

/** After every seed's clear: what is still numbered then is a person's, and every other number is free again. */
export async function issuingFor(
  tx: Tx,
  centreId: string,
  plan: SeriesPlan,
): Promise<{ numbers: SeededNumbers; billing: BillingService }> {
  const series = await tx.numberSeries.findMany({ where: { centreId } })
  const kept = await tx.billingDocument.findMany({ where: { centreId }, select: { number: true } })
  const numbers = new SeededNumbers(series, plan, new Set(kept.map((document) => document.number)))
  // Only a staff invoice writes an audit entry, and the seed's is the customer's.
  return { numbers, billing: new BillingService(numbers as unknown as NumberSeriesService, null as never) }
}

/** Seals a merchant secret as `GatewaySecretCipher.encrypt` does: the seed with its dev key, a trial with the api's own. */
export type SealSecret = (
  owner: { centreId: string; provider: PaymentProvider; merchantId: string },
  secret: string,
) => { ciphertext: Buffer<ArrayBuffer>; keyRef: string }

/** A centre on a simulator's merchant, in test mode. A person's connected account is archived. */
export async function seedTestGateway(
  tx: Tx,
  centreId: string,
  { id, merchantId, secret }: { id: string; merchantId: string; secret: string },
  now: Date,
  seal: SealSecret,
): Promise<string> {
  await tx.paymentGatewayAccount.updateMany({
    where: { centreId, archivedAt: null, id: { not: id } },
    data: { archivedAt: now },
  })
  const provider = PaymentProvider.comgate
  const { ciphertext, keyRef } = seal({ centreId, provider, merchantId }, secret)
  const values = {
    provider,
    merchantId,
    secretCiphertext: ciphertext,
    keyRef,
    testMode: true,
    wentLiveAt: null,
    archivedAt: null,
  }
  await tx.paymentGatewayAccount.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  return id
}

/** Every document this seed issued stays silent: a seeded payment's mail is long gone, and a reseed must not send it. */
export async function closeMails(tx: Tx, centreId: string, now: Date, mails: readonly SilentMail[]): Promise<void> {
  await tx.notificationOutbox.createMany({
    data: mails.map(({ document, kind, recipientProfileId }) => ({
      ...outboxRow({
        centreId,
        recipientProfileId,
        language: document.language,
        kind,
        dedupeIds: [document.id],
        payload: { billingDocumentId: document.id },
        sendAfter: now,
      }),
      status: OutboxStatus.skipped,
      outcome: NotificationOutcome.stale,
    })),
    skipDuplicates: true,
  })
}
