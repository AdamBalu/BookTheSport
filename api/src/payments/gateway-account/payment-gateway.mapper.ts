import { Injectable } from '@nestjs/common'

import { PaymentGatewayAccount } from '../../../generated/prisma'
import { PaymentGatewayAccountDto, PaymentGatewayDto } from './payment-gateway.dto'

/** The columns a reader may see: never the ciphertext. */
export type GatewayAccountFields = Pick<PaymentGatewayAccount, 'provider' | 'merchantId' | 'testMode' | 'createdAt'>

interface GatewaySetupExtra {
  notifyUrl: string
  serverIps: string[]
  liveAllowed: boolean
}

const MASK = '••••'
const SHOWN_CHARACTERS = 4

/** The drawn `•••• 3456`. A short id shows at most half of itself. */
const maskMerchantId = (merchantId: string): string => {
  const shown = Math.min(SHOWN_CHARACTERS, Math.floor(merchantId.length / 2))
  return shown === 0 ? MASK : `${MASK} ${merchantId.slice(-shown)}`
}

@Injectable()
export class PaymentGatewayMapper {
  mapGatewayToDto(account: GatewayAccountFields | null, extra: GatewaySetupExtra): PaymentGatewayDto {
    return {
      account: account && this.mapAccountToDto(account),
      notifyUrl: extra.notifyUrl,
      serverIps: extra.serverIps,
      liveAllowed: extra.liveAllowed,
    }
  }

  /** Payments design §6: what an audit entry may hold. A new row is a new secret, so a rotation is never an empty diff. */
  auditedFields(account: GatewayAccountFields): Record<string, unknown> {
    return {
      merchantIdMasked: maskMerchantId(account.merchantId),
      testMode: account.testMode,
      secretChangedAt: account.createdAt,
    }
  }

  private mapAccountToDto(account: GatewayAccountFields): PaymentGatewayAccountDto {
    return {
      provider: account.provider,
      merchantIdMasked: maskMerchantId(account.merchantId),
      testMode: account.testMode,
      secretChangedAt: account.createdAt,
    }
  }
}
