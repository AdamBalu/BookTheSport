import { Injectable } from '@nestjs/common'

import { Currency, LedgerTransactionKind, ProductKind, RefundReason, Tender } from '../../../generated/prisma'
import type { LocalDate } from '../../catalogue/availability/local-time'
import { ProductKindEnum } from '../../products/holdings/holdings.enum'
import { CreditEntryExtra, CreditEntryRow, CreditRules } from '../../sales/credit/credit.service'
import { roundCash } from '../../sales/ledger/cash-rounding'
import { DeskPaymentsMapper } from '../desk/desk-payments.mapper'
import { CreditEntryDto, CreditTopUpOptionsDto, CustomerCreditDto, WalletDto } from './credit.dto'
import { CreditEntryKindEnum, CreditEntryMethodEnum } from './credit.enum'

interface WalletExtra {
  balanceMinor: number
  availableMinor: number
  currency: Currency
  expiresOn: LocalDate | null
  depositMinor: number | null
  debtMinor: number
  online: boolean
}

interface CustomerCreditExtra {
  balanceMinor: number
  availableMinor: number
  currency: Currency
  expiresOn: LocalDate | null
  lastTopUp: CustomerCreditDto['lastTopUp']
  restorableMinor: number
}

const TENDER_METHODS: Record<Tender, CreditEntryMethodEnum | null> = {
  [Tender.gateway]: CreditEntryMethodEnum.GATEWAY,
  [Tender.cash]: CreditEntryMethodEnum.CASH,
  [Tender.card_terminal]: CreditEntryMethodEnum.CARD_TERMINAL,
  [Tender.credit]: null,
  [Tender.voucher]: null,
}

const PRODUCT_KINDS: Record<ProductKind, ProductKindEnum> = {
  [ProductKind.pass]: ProductKindEnum.PASS,
  [ProductKind.membership]: ProductKindEnum.MEMBERSHIP,
  [ProductKind.gift_voucher]: ProductKindEnum.GIFT_VOUCHER,
}

/** The wallets a gateway payment names as its channel; any other is "online". */
const WALLET_METHODS: Readonly<Record<string, CreditEntryMethodEnum>> = {
  apple_pay: CreditEntryMethodEnum.APPLE_PAY,
  google_pay: CreditEntryMethodEnum.GOOGLE_PAY,
}

@Injectable()
export class CreditMapper {
  constructor(private readonly documents: DeskPaymentsMapper) {}

  mapWalletToDto(rules: CreditRules, extra: WalletExtra): WalletDto {
    return {
      balanceMinor: extra.balanceMinor,
      availableMinor: extra.availableMinor,
      currency: extra.currency,
      expiresOn: extra.expiresOn,
      expiryMonths: rules.expiryMonths,
      payoutAllowed: rules.payoutAllowed,
      depositMinor: extra.depositMinor,
      debtMinor: extra.debtMinor,
      topUp: Object.assign(this.mapTopUpOptions(rules), { online: extra.online }),
    }
  }

  mapCustomerCreditToDto(rules: CreditRules, extra: CustomerCreditExtra): CustomerCreditDto {
    return {
      balanceMinor: extra.balanceMinor,
      availableMinor: extra.availableMinor,
      currency: extra.currency,
      expiresOn: extra.expiresOn,
      lastTopUp: extra.lastTopUp,
      topUp: this.mapTopUpOptions(rules),
      payoutAllowed: rules.payoutAllowed,
      payoutCashMinor: roundCash(extra.availableMinor, extra.currency).amountMinor,
      restorableMinor: extra.restorableMinor,
    }
  }

  mapArrayEntryToDto(rows: readonly CreditEntryRow[], extra: CreditEntryExtra): CreditEntryDto[] {
    return rows.map((row) => this.mapEntryToDto(row, extra))
  }

  mapEntryToDto(row: CreditEntryRow, extra: CreditEntryExtra): CreditEntryDto {
    const kind = this.kindOf(row, extra)
    const orderId = row.orderId ?? ''
    return {
      id: row.id,
      at: row.at,
      amountMinor: row.amountMinor,
      kind,
      method: this.methodOf(kind, orderId, extra),
      booking: (row.bookingId === null ? undefined : extra.bookings.get(row.bookingId)) ?? null,
      product: kind === CreditEntryKindEnum.PRODUCT ? this.productOf(orderId, extra) : null,
      document: this.documentOf(kind, orderId, extra),
    }
  }

  private mapTopUpOptions(rules: CreditRules): CreditTopUpOptionsDto {
    const { customAllowed, customMinMinor: minMinor, customMaxMinor: maxMinor } = rules
    return {
      presetsMinor: [...rules.presetsMinor],
      custom: customAllowed && minMinor !== null && maxMinor !== null ? { minMinor, maxMinor } : null,
    }
  }

  /** A reversal is the same kind with opposite signs. A kind that never touches a credit account is a bug, not a row. */
  private kindOf(row: CreditEntryRow, extra: CreditEntryExtra): CreditEntryKindEnum {
    switch (row.kind) {
      case LedgerTransactionKind.credit_top_up:
        return row.amountMinor > 0 ? CreditEntryKindEnum.TOP_UP : CreditEntryKindEnum.TOP_UP_CORRECTED
      case LedgerTransactionKind.credit_spend:
        // A draw the switch to live gave back (credit design §2.9): money in, for that booking or product.
        if (row.amountMinor > 0) return CreditEntryKindEnum.REFUND
        if (row.orderId !== null && extra.products.has(row.orderId)) return CreditEntryKindEnum.PRODUCT
        return row.feeOnly ? CreditEntryKindEnum.FEE : CreditEntryKindEnum.BOOKING
      case LedgerTransactionKind.refund:
        // No `Refund` row: the switch to live took back the credit a refund of test money had left.
        if (!extra.refunds.has(row.id)) return CreditEntryKindEnum.TOP_UP_CORRECTED
        return extra.refunds.get(row.id)?.reason === RefundReason.customer_cancelled
          ? CreditEntryKindEnum.CANCELLATION_REFUND
          : CreditEntryKindEnum.REFUND
      case LedgerTransactionKind.credit_expiry:
        return row.amountMinor < 0 ? CreditEntryKindEnum.EXPIRY : CreditEntryKindEnum.EXPIRY_RESTORED
      case LedgerTransactionKind.credit_payout:
        return CreditEntryKindEnum.PAYOUT
      case LedgerTransactionKind.profile_merge:
        return CreditEntryKindEnum.MERGE
      case LedgerTransactionKind.opening_balance:
        return CreditEntryKindEnum.OPENING
      default:
        throw new Error(`A ${row.kind} transaction does not belong on a credit account.`)
    }
  }

  private methodOf(kind: CreditEntryKindEnum, orderId: string, extra: CreditEntryExtra): CreditEntryMethodEnum | null {
    if (kind === CreditEntryKindEnum.PAYOUT) {
      const tender = extra.payouts.get(orderId)?.tender ?? null
      return tender === null ? null : TENDER_METHODS[tender]
    }
    if (kind !== CreditEntryKindEnum.TOP_UP && kind !== CreditEntryKindEnum.TOP_UP_CORRECTED) return null
    const payment = extra.payments.get(orderId)
    if (payment === undefined) return null
    return (payment.channel === null ? undefined : WALLET_METHODS[payment.channel]) ?? TENDER_METHODS[payment.tender]
  }

  private productOf(orderId: string, extra: CreditEntryExtra): CreditEntryDto['product'] {
    const product = extra.products.get(orderId)
    return product === undefined ? null : { kind: PRODUCT_KINDS[product.kind], name: product.name }
  }

  private documentOf(kind: CreditEntryKindEnum, orderId: string, extra: CreditEntryExtra): CreditEntryDto['document'] {
    if (kind !== CreditEntryKindEnum.PAYOUT) return null
    const document = extra.documents.get(orderId)
    return document === undefined ? null : this.documents.mapDocumentToDto(document)
  }
}
