import { Injectable } from '@nestjs/common'
import { createHash, timingSafeEqual } from 'node:crypto'

import { PaymentGatewayAccount, PaymentProvider } from '../../../generated/prisma'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { GatewayCredentials } from '../gateway/payment-gateway.port'
import { GatewaySecretCipher } from './gateway-secret.cipher'

/** `timingSafeEqual` wants equal lengths; digests also keep a secret's length out of the comparison. */
const digestOf = (secret: string): Buffer => createHash('sha256').update(secret, 'utf8').digest()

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
    const newest = await this.newestOf(tx, account.provider, account.merchantId)
    return { merchantId: account.merchantId, secret: this.secretOf(newest ?? account), testMode: account.testMode }
  }

  /**
   * A notification's credentials (§5.2): archived rows answer too, because a payment may outlive its account, and plan
   * P12's newest row holds the merchant's one live secret. False for a merchant this centre has never had.
   */
  async merchantSecretMatches(
    tx: TenantTx,
    provider: PaymentProvider,
    merchantId: string,
    secret: string,
  ): Promise<boolean> {
    const newest = await this.newestOf(tx, provider, merchantId)
    return newest !== null && timingSafeEqual(digestOf(this.secretOf(newest)), digestOf(secret))
  }

  /**
   * Whether a payment pinned to this account in test mode has been overtaken by real money (payments design §3, §5.3): its
   * own row went live, or the centre's active account did, because a rotation leaves the pinned row archived in the mode
   * it had. `FOR SHARE` makes a switch running now either wait for what lands under this lock, or be seen as live here.
   */
  async wentLive(tx: TenantTx, accountId: string): Promise<boolean> {
    const accounts = await tx.$queryRaw<{ test_mode: boolean }[]>`
      SELECT test_mode FROM payment_gateway_account
      WHERE id = ${accountId}::uuid
         OR (archived_at IS NULL
             AND centre_id = (SELECT centre_id FROM payment_gateway_account WHERE id = ${accountId}::uuid))
      FOR SHARE`
    return accounts.some(({ test_mode }) => !test_mode)
  }

  private newestOf(tx: TenantTx, provider: PaymentProvider, merchantId: string): Promise<PaymentGatewayAccount | null> {
    return tx.paymentGatewayAccount.findFirst({
      where: { provider, merchantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
  }

  private secretOf(account: PaymentGatewayAccount): string {
    return this.cipher.decrypt(account, account.keyRef, account.secretCiphertext)
  }
}
