import { Inject, Injectable } from '@nestjs/common'

import { ActorKind, RefundStatus, Tender } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import type { TenantTx } from '../../sales/settlement/settlement.port'
import { TenantDb } from '../../tenancy/tenant-db.service'
import {
  GatewayCredentials,
  gatewayOf,
  PAYMENT_GATEWAYS,
  PaymentGateway,
  PaymentGateways,
} from '../gateway/payment-gateway.port'
import { GatewayCredentialsService } from '../gateway-account/gateway-credentials.service'
import { RefundOutcomes } from './refund-outcomes'

/** Payments design §5.5: at most this many sent per centre per run. */
const SEND_BATCH = 100
/** A `sending` older than this lost its worker mid-call: nobody knows what the gateway did. */
const SENDING_FOR_MS = 10 * 60_000
/** §2.7: only a failure proven before sending goes back, and at most this many times. */
const MAX_SEND_ATTEMPTS = 5

const SYSTEM = { actor: { kind: ActorKind.system, staffId: null }, updatedBy: null }

type RefundAnswer = Awaited<ReturnType<PaymentGateway['refund']>>

interface ClaimedRefund {
  id: string
  orderId: string
  bookingId: string | null
  amountMinor: number
  sendAttempts: number
  transactionId: string
  gateway: PaymentGateway
  credentials: GatewayCredentials
}

/**
 * Payments design §2.7, §5.5 step 2: a claim in its own commit, the call outside any transaction, the outcome in another.
 * The claim is what stops a second send: nothing but a failure proven before sending ever returns a row to `pending`,
 * because Comgate has no refund status and its `refId` is not unique, so a retry after an unknown answer can pay twice.
 * A crash anywhere after the claim leaves `sending`, which a person resolves once it has aged into `needs_check`.
 */
@Injectable()
export class RefundSender {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
    private readonly credentials: GatewayCredentialsService,
    private readonly outcomes: RefundOutcomes,
    private readonly logger: CustomLogger,
  ) {}

  /** Answers how many refunds could not be sent or recorded. */
  async run(centreId: string, now: Date = new Date()): Promise<number> {
    const refundIds = await this.tenantDb.run(centreId, async (tx) => {
      await tx.refund.updateMany({
        where: { status: RefundStatus.sending, sendingAt: { lte: new Date(now.getTime() - SENDING_FOR_MS) } },
        data: { status: RefundStatus.needs_check },
      })
      const pending = await tx.refund.findMany({
        where: { status: RefundStatus.pending, tender: Tender.gateway },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: SEND_BATCH,
      })
      return pending.map(({ id }) => id)
    })
    let failed = 0
    for (const refundId of refundIds)
      await this.send(centreId, refundId, now).catch((err: unknown) => {
        failed += 1
        this.logger.errorWithCapture({
          message: 'A refund could not be sent or recorded.',
          code: 'REFUND_SEND_FAILED',
          centreId,
          refundId,
          reason: err instanceof Error ? err.message : String(err),
        })
      })
    return failed
  }

  private async send(centreId: string, refundId: string, now: Date): Promise<void> {
    const claimed = await this.tenantDb.run(centreId, (tx) => this.claim(tx, refundId, now))
    if (claimed === null) return
    const answer = await this.call(centreId, claimed)
    await this.tenantDb.run(centreId, (tx) => this.record(tx, claimed, answer, now))
    if (answer !== 'accepted')
      this.logger.warn({
        message: 'A refund was not accepted.',
        code: 'REFUND_NOT_ACCEPTED',
        centreId,
        refundId,
        answer,
      })
  }

  /** Everything that can fail before the call fails here, with the row still `pending`. */
  private async claim(tx: TenantTx, refundId: string, now: Date): Promise<ClaimedRefund | null> {
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      select: {
        orderId: true,
        bookingId: true,
        amountMinor: true,
        sendAttempts: true,
        payment: { select: { testMode: true, provider: true, gatewayAccountId: true, providerTransactionId: true } },
      },
    })
    const { payment } = refund
    if (!payment?.provider || payment.gatewayAccountId === null || payment.providerTransactionId === null)
      throw new Error('A gateway refund needs its payment on the gateway.')
    const credentials = await this.credentials.forAccount(tx, payment.gatewayAccountId)
    const { count } = await tx.refund.updateMany({
      where: { id: refundId, status: RefundStatus.pending },
      data: { status: RefundStatus.sending, sendingAt: now, sendAttempts: { increment: 1 } },
    })
    if (count === 0) return null
    return {
      id: refundId,
      orderId: refund.orderId,
      bookingId: refund.bookingId,
      amountMinor: refund.amountMinor,
      sendAttempts: refund.sendAttempts + 1,
      transactionId: payment.providerTransactionId,
      gateway: gatewayOf(this.gateways, payment.provider),
      // The mode the payment was made in, whatever the account's row says now (§2.9, plan P12).
      credentials: { ...credentials, testMode: payment.testMode },
    }
  }

  /** The claim is committed, so a rejection may follow a request that went out: it is an unknown answer. */
  private async call(centreId: string, claimed: ClaimedRefund): Promise<RefundAnswer> {
    try {
      return await claimed.gateway.refund(claimed.credentials, {
        transactionId: claimed.transactionId,
        amountMinor: claimed.amountMinor,
        reference: claimed.id,
      })
    } catch (err: unknown) {
      this.logger.warn({
        message: 'A refund call failed.',
        code: 'REFUND_CALL_FAILED',
        centreId,
        refundId: claimed.id,
        reason: err instanceof Error ? err.message : String(err),
      })
      return 'unknown'
    }
  }

  private async record(tx: TenantTx, claimed: ClaimedRefund, answer: RefundAnswer, now: Date): Promise<void> {
    const posting = { ...SYSTEM, now }
    const from = [RefundStatus.sending]
    const where = { id: claimed.id, status: RefundStatus.sending }
    switch (answer) {
      case 'accepted':
        await this.outcomes.accept(tx, claimed, from, posting)
        return
      case 'refused':
        await this.outcomes.fail(tx, claimed, from, posting)
        return
      case 'unknown':
        await tx.refund.updateMany({ where, data: { status: RefundStatus.needs_check } })
        return
      case 'not_sent':
        if (claimed.sendAttempts >= MAX_SEND_ATTEMPTS) await this.outcomes.fail(tx, claimed, from, posting)
        else await tx.refund.updateMany({ where, data: { status: RefundStatus.pending, sendingAt: null } })
    }
  }
}
