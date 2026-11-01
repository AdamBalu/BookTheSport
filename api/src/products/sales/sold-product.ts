import { HttpStatus } from '@nestjs/common'

import { Prisma, Product, ProductStatus } from '../../../generated/prisma'
import { fromLocalDate, LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { periodEnd } from '../memberships/membership-dates'

/** What a sale copies from a product and what decides whether it can still be sold. */
export const SOLD_PRODUCT = {
  items: {
    orderBy: [{ activity: { sortOrder: 'asc' } }, { activityId: 'asc' }],
    include: { activity: { select: { name: true, archivedAt: true } } },
  },
  grantsGroup: { select: { name: true, archivedAt: true } },
  freeTimeActivity: { select: { minMinutes: true, archivedAt: true } },
} as const satisfies Prisma.ProductInclude

export type SoldProduct = Prisma.ProductGetPayload<{ include: typeof SOLD_PRODUCT }>

/** What issuing a holding reads of a product: the product as it stands, or as it was when the sale started. */
export type IssuedProduct = Pick<
  Product,
  | 'id'
  | 'centreId'
  | 'kind'
  | 'validUntilDate'
  | 'validityMonths'
  | 'grantsGroupId'
  | 'periodMonths'
  | 'horizonDays'
  | 'freeMinutesPerPeriod'
  | 'freeTimeActivityId'
> & {
  items: readonly { activityId: string; uses: number; minutesPerUse: number }[]
  freeTimeActivity: { minMinutes: number } | null
}

/**
 * What a sale promised beyond its name and price, frozen when it starts (design §8.2, "what they were shown"): an edit
 * while the customer is at the gateway changes nothing they bought. It stands in `Payment.checkoutSnapshot`, ids, counts
 * and a date; a sale paid on the spot has no such window and needs none.
 */
export interface SoldTerms {
  items: { activityId: string; uses: number; minutesPerUse: number }[]
  validUntilDate: LocalDate | null
  validityMonths: number | null
  grantsGroupId: string | null
  periodMonths: number | null
  horizonDays: number | null
  freeTime: { activityId: string; minutes: number; minutesPerUse: number } | null
}

export const soldTermsOf = (product: SoldProduct): SoldTerms => ({
  items: product.items.map(({ activityId, uses, minutesPerUse }) => ({ activityId, uses, minutesPerUse })),
  validUntilDate: product.validUntilDate === null ? null : toLocalDate(product.validUntilDate),
  validityMonths: product.validityMonths,
  grantsGroupId: product.grantsGroupId,
  periodMonths: product.periodMonths,
  horizonDays: product.horizonDays,
  freeTime:
    product.freeTimeActivityId === null || product.freeMinutesPerPeriod === null || product.freeTimeActivity === null
      ? null
      : {
          activityId: product.freeTimeActivityId,
          minutes: product.freeMinutesPerPeriod,
          minutesPerUse: product.freeTimeActivity.minMinutes,
        },
})

/** The product with what the sale froze; a payment started before terms were frozen reads the product as it stands. */
export function withSoldTerms(product: SoldProduct, terms: SoldTerms | null): IssuedProduct {
  if (terms === null) return product
  return {
    ...product,
    items: terms.items,
    validUntilDate: terms.validUntilDate === null ? null : fromLocalDate(terms.validUntilDate),
    validityMonths: terms.validityMonths,
    grantsGroupId: terms.grantsGroupId,
    periodMonths: terms.periodMonths,
    horizonDays: terms.horizonDays,
    freeTimeActivityId: terms.freeTime?.activityId ?? null,
    freeMinutesPerPeriod: terms.freeTime?.minutes ?? null,
    freeTimeActivity: terms.freeTime === null ? null : { minMinutes: terms.freeTime.minutesPerUse },
  }
}

/** The terms a payment's snapshot holds, or null: a held order's snapshot, or a debt's payment, has none. */
export const soldTermsIn = (snapshot: Prisma.JsonValue): SoldTerms | null => {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  const { soldTerms } = snapshot as { soldTerms?: SoldTerms }
  return soldTerms ?? null
}

/**
 * Whether the product can be sold today: live, not past its date, and naming no group or activity since archived. Nothing
 * blocks those archives (plan V2's note), so the sale is where it shows.
 */
export function isOnSale(product: SoldProduct, today: LocalDate): boolean {
  if (product.status !== ProductStatus.active) return false
  if (product.validUntilDate !== null && toLocalDate(product.validUntilDate) < today) return false
  if (product.grantsGroup?.archivedAt) return false
  if (product.freeTimeActivity?.archivedAt) return false
  return product.items.every((item) => item.activity.archivedAt === null)
}

export const notOnSale = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PRODUCT_NOT_ON_SALE, 'This product is not on sale.')

/** A pass's or a voucher's last day: the product's date, or its months from the sale, or none (passes design §2.1). */
export function validUntilOf(
  product: Pick<Product, 'validUntilDate' | 'validityMonths'>,
  today: LocalDate,
): Date | null {
  if (product.validUntilDate !== null) return product.validUntilDate
  return product.validityMonths === null ? null : fromLocalDate(periodEnd(today, product.validityMonths))
}
