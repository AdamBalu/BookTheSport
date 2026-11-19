import { DiscountKind, Prisma, ProductKind, ProductStatus } from '../../../../generated/prisma'
import { fromLocalDate, LocalDate } from '../../../catalogue/availability/local-time'
import { SampleTx as Tx } from './sample-tx'

const VAT_RATE_BP = 2100

type ProductValues = Omit<Prisma.ProductUncheckedCreateInput, 'id' | 'centreId' | 'items'>

const NOT_A_MEMBERSHIP = {
  periodMonths: null,
  grantsGroupId: null,
  horizonDays: null,
  freeTimeActivityId: null,
  freeMinutesPerPeriod: null,
} as const

export const passValues = (
  name: string,
  priceMinor: number,
  validityMonths: number | null,
  extra: { soldOnline?: boolean; vatRateBp?: number } = {},
): ProductValues => ({
  kind: ProductKind.pass,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: extra.vatRateBp ?? VAT_RATE_BP,
  validityMonths,
  validUntilDate: null,
  ...NOT_A_MEMBERSHIP,
  voucherValueMinor: null,
  soldOnline: extra.soldOnline ?? true,
  soldAtDesk: true,
})

export const voucherValues = (name: string, priceMinor: number): ProductValues => ({
  kind: ProductKind.gift_voucher,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: 0,
  validityMonths: 12,
  validUntilDate: null,
  ...NOT_A_MEMBERSHIP,
  voucherValueMinor: priceMinor,
  soldOnline: true,
  soldAtDesk: true,
})

export const membershipValues = (
  name: string,
  priceMinor: number,
  periodMonths: number,
  extra: { horizonDays: number; freeTimeActivityId: string; freeMinutesPerPeriod: number } | null,
  grantsGroupId: string,
): ProductValues => ({
  kind: ProductKind.membership,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: VAT_RATE_BP,
  validityMonths: null,
  validUntilDate: null,
  periodMonths,
  grantsGroupId,
  horizonDays: extra?.horizonDays ?? null,
  freeTimeActivityId: extra?.freeTimeActivityId ?? null,
  freeMinutesPerPeriod: extra?.freeMinutesPerPeriod ?? null,
  voucherValueMinor: null,
  soldOnline: true,
  soldAtDesk: true,
})

export interface ItemSeed {
  activityId: string
  uses: number
  minutesPerUse: number
}

export const hourly = (activityId: string, uses: number): ItemSeed => ({ activityId, uses, minutesPerUse: 60 })

/** A person's change to a seeded product goes back on a reseed; the items are written again, nothing names them. */
export async function writeProduct(
  tx: Tx,
  centreId: string,
  id: string,
  values: ProductValues,
  items: readonly ItemSeed[] = [],
): Promise<void> {
  await tx.product.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  await tx.productPassItem.deleteMany({ where: { centreId, productId: id } })
  await tx.productPassItem.createMany({ data: items.map((item) => ({ centreId, productId: id, ...item })) })
}

/** One code per rule, as the admin's route writes them; dates and archive kept in step. A person's change goes back. */
export async function writeDiscountCode(
  tx: Tx,
  centreId: string,
  code: {
    id: string
    ruleId: string
    code: string
    activityId: string
    percentBp: number
    from: LocalDate | null
    to: LocalDate | null
    maxUses: number | null
  },
): Promise<void> {
  const dates = {
    validFrom: code.from === null ? null : fromLocalDate(code.from),
    validTo: code.to === null ? null : fromLocalDate(code.to),
    archivedAt: null,
  }
  const rule = { activityId: code.activityId, kind: DiscountKind.percent, value: code.percentBp, ...dates }
  await tx.discountRule.upsert({
    where: { id: code.ruleId },
    create: { id: code.ruleId, centreId, ...rule },
    update: rule,
  })
  const values = {
    discountRuleId: code.ruleId,
    code: code.code,
    maxUses: code.maxUses,
    maxUsesPerCustomer: null,
    version: 0,
    ...dates,
  }
  await tx.discountCode.upsert({ where: { id: code.id }, create: { id: code.id, centreId, ...values }, update: values })
}
