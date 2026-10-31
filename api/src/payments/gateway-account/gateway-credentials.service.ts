import { Injectable } from '@nestjs/common'

import { PaymentGatewayAccount, PaymentProvider } from '../../../generated/prisma'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { GatewayCredentials } from '../gateway/payment-gateway.port'
import { GatewaySecretCipher } from './gateway-secret.cipher'

/** The active account's credentials, with the row a new payment pins itself to. */
export interface ActiveGatewayCredentials extends GatewayCredentials {
  accountId: string
}

/**
 * The only reader of a decrypted secret (payments design §2.10). Reachable from `src/payments` only (dependency-cruiser
 * `gateway-credentials-in-payments`). `tx` runs in the centre it asks about.
 */
@Injectable()
export class GatewayCredentialsService {
  constructor(private readonly cipher: GatewaySecretCipher) {}

  /** Null when the centre has no connected account. */
  async active(tx: TenantTx, provider: PaymentProvider): Promise<ActiveGatewayCredentials | null> {
    const account = await tx.paymentGatewayAccount.findFirst({ where: { provider, archivedAt: null } })
    if (!account) return null
    return {
      accountId: account.id,
      merchantId: account.merchantId,
      secret: this.secretOf(account),
      testMode: account.testMode,
    }
  }

  /**
   * For work pinned to an account, archived or not. Plan P12: a merchant has one secret, so after a rotation the old
   * row's secret is dead and the newest row of the same merchant answers. A row archived because the merchant changed
   * is its own newest row, and keeps its own credentials. `testMode` is the row's current mode; a payment's pinned
   * `testMode` wins over it.
   */
  async forAccount(tx: TenantTx, accountId: string): Promise<GatewayCredentials> {
    const account = await tx.paymentGatewayAccount.findUniqueOrThrow({ where: { id: accountId } })
    const newest = await tx.paymentGatewayAccount.findFirstOrThrow({
      where: { provider: account.provider, merchantId: account.merchantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    return { merchantId: account.merchantId, secret: this.secretOf(newest), testMode: account.testMode }
  }

  private secretOf(account: PaymentGatewayAccount): string {
    return this.cipher.decrypt(account, account.keyRef, account.secretCiphertext)
  }
}
