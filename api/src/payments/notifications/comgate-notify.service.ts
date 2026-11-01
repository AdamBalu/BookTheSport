import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import { GatewayEventOutcome, PaymentProvider } from '../../../generated/prisma'
import { logSafeReason } from '../../logging/log-safe-reason'
import { CustomLogger } from '../../logging/logger.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { GatewayNotification, gatewayOf, PAYMENT_GATEWAYS, PaymentGateways } from '../gateway/payment-gateway.port'
import { GatewayCredentialsService } from '../gateway-account/gateway-credentials.service'
import { PaymentConfirmer } from '../payment-confirmer'

const PROVIDER = PaymentProvider.comgate
/** A preauth's state. v1 never asks for one, so a push naming it is worth a line in the log and nothing else (§5.2). */
const AUTHORIZED = 'AUTHORIZED'

type RecordedEvent =
  { next: 'refused' } | { next: 'answered' } | { next: 'apply'; paymentId: string; providerEventKey: string }

/**
 * Payments design §5.2, in its order. The notification's own `status`, `price` and `test` decide nothing: it only says
 * that one transaction is worth asking about, and `PaymentConfirmer` acts on the gateway's answer.
 */
@Injectable()
export class ComgateNotifyService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly credentials: GatewayCredentialsService,
    private readonly confirmer: PaymentConfirmer,
    private readonly logger: CustomLogger,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  async receive(centreId: string, sourceIp: string, body: unknown): Promise<HttpStatus> {
    const gateway = gatewayOf(this.gateways, PROVIDER)
    if (!gateway.acceptsSource(sourceIp)) {
      this.logger.warn({
        message: 'A notification came from an address outside the list.',
        code: 'PAYMENT_NOTIFY_SOURCE_REFUSED',
        centreId,
      })
      return HttpStatus.FORBIDDEN
    }
    const notification = gateway.parseNotification(body)
    if (!notification) return HttpStatus.BAD_REQUEST
    try {
      return await this.process(centreId, sourceIp, notification)
    } catch (err: unknown) {
      this.logger.errorWithCapture({
        message: 'A notification could not be processed. The gateway will send it again.',
        code: 'PAYMENT_NOTIFY_FAILED',
        centreId,
        reason: logSafeReason(err),
      })
      return HttpStatus.SERVICE_UNAVAILABLE
    }
  }

  private async process(centreId: string, sourceIp: string, notification: GatewayNotification): Promise<HttpStatus> {
    const event = await this.tenantDb.run(centreId, (tx) => this.verifyAndRecord(tx, centreId, sourceIp, notification))
    if (event.next === 'refused') {
      this.logger.warn({
        message: 'A notification named an unknown merchant or a wrong secret.',
        code: 'PAYMENT_NOTIFY_CREDENTIALS_REFUSED',
        centreId,
      })
      return HttpStatus.FORBIDDEN
    }
    if (event.next === 'answered') return HttpStatus.OK
    const { paymentId, providerEventKey } = event
    if (notification.status === AUTHORIZED)
      this.logger.warn({ message: 'A preauthorisation was notified.', code: 'PAYMENT_NOTIFY_AUTHORIZED', paymentId })
    await this.confirmer.sync(centreId, paymentId, 'notification', (tx, outcome) =>
      this.stamp(tx, providerEventKey, outcome),
    )
    return HttpStatus.OK
  }

  /** Nothing is written before the secret has matched. `tx` runs in the centre of the address, so RLS decides whose. */
  private async verifyAndRecord(
    tx: TenantTx,
    centreId: string,
    sourceIp: string,
    { merchantId, secret, transactionId, status }: GatewayNotification,
  ): Promise<RecordedEvent> {
    if (!(await this.credentials.merchantSecretMatches(tx, PROVIDER, merchantId, secret))) return { next: 'refused' }
    const payment = await tx.payment.findUnique({
      where: {
        centreId_provider_providerTransactionId: { centreId, provider: PROVIDER, providerTransactionId: transactionId },
      },
      select: { id: true },
    })
    const providerEventKey = `${transactionId}:${status}`
    await tx.paymentGatewayEvent.createMany({
      data: [{ centreId, paymentId: payment?.id ?? null, provider: PROVIDER, providerEventKey, sourceIp }],
      skipDuplicates: true,
    })
    const { processedAt } = await tx.paymentGatewayEvent.findUniqueOrThrow({
      where: { centreId_provider_providerEventKey: { centreId, provider: PROVIDER, providerEventKey } },
      select: { processedAt: true },
    })
    if (processedAt !== null) return { next: 'answered' }
    if (!payment) {
      // A shop sharing the connection: a refusal would make Comgate retry 1000 times.
      await this.stamp(tx, providerEventKey, GatewayEventOutcome.ignored_unknown)
      return { next: 'answered' }
    }
    return { next: 'apply', paymentId: payment.id, providerEventKey }
  }

  /** Guarded: of two pushes racing to the same key, the first outcome stays and the loser's `duplicate` is dropped. */
  private async stamp(tx: TenantTx, providerEventKey: string, outcome: GatewayEventOutcome): Promise<void> {
    await tx.paymentGatewayEvent.updateMany({
      where: { provider: PROVIDER, providerEventKey, processedAt: null },
      data: { processedAt: new Date(), outcome },
    })
  }
}
