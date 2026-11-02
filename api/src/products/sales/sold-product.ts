import { HttpStatus } from '@nestjs/common'

import { Prisma, Product, ProductKind, ProductStatus } from '../../../generated/prisma'
import { addDays, fromLocalDate, LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CentreModuleEnum, CentreModuleSet } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { periodEnd } from '../memberships/membership-dates'

const KIND_MODULES: Readonly<Record<ProductKind, CentreModuleEnum>> = {
  [ProductKind.pass]: CentreModuleEnum.PASSES,
  [ProductKind.membership]: CentreModuleEnum.PASSES,
  [ProductKind.gift_voucher]: CentreModuleEnum.VOUCHERS,
}

/** The kinds this centre has (centre modules design §7.3); a route's tag can't tell one kind from another. */
export const kindsOn = (set: CentreModuleSet): ProductKind[] =>
  Object.values(ProductKind).filter((kind) => set[KIND_MODULES[kind]])

export const requireKind = (set: CentreModuleSet, kind: ProductKind): void => {
  requireModule(set, KIND_MODULES[kind])
}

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
  /** The day the buyer chose it to start; null is from the day it is issued. */
  chosenStart: LocalDate | null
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
  /** The start the buyer chose. Absent on a payment started before a start could be chosen. */
  validFrom?: LocalDate | null
}

export const soldTermsOf = (product: SoldProduct, validFrom: LocalDate | null = null): SoldTerms => ({
  validFrom,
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
  if (terms === null) return { ...product, chosenStart: null }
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
    chosenStart: terms.validFrom ?? null,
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

/** A pass's or a voucher's last day: the product's date, or its months from its first day, or none (passes design §2.1). */
export function validUntilOf(
  product: Pick<Product, 'validUntilDate' | 'validityMonths'>,
  from: LocalDate,
): Date | null {
  if (product.validUntilDate !== null) return product.validUntilDate
  return product.validityMonths === null ? null : fromLocalDate(periodEnd(from, product.validityMonths))
}

/** Who picks a start: a customer within the product's setting, staff on any day from today to the product's last. */
export type StartChooser = 'customer' | 'staff'

type StartRule = Pick<Product, 'kind' | 'startChoice' | 'startChoiceDays' | 'validUntilDate'>

/** The first and last day this chooser may pick, or null when this product offers no choice. No last day: no limit. */
export function startChoiceOf(
  product: StartRule,
  today: LocalDate,
  chooser: StartChooser,
): { earliest: LocalDate; latest: LocalDate | null } | null {
  if (product.kind === ProductKind.gift_voucher) return null
  if (chooser === 'staff')
    return { earliest: today, latest: product.validUntilDate === null ? null : toLocalDate(product.validUntilDate) }
  return product.startChoice ? { earliest: today, latest: addDays(today, product.startChoiceDays) } : null
}

const startRefused = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)

/** 409 unless this chooser may start this product on that day, by the centre's calendar. Only asked as a sale starts. */
export function assertStartChoice(
  product: StartRule,
  validFrom: LocalDate,
  today: LocalDate,
  chooser: StartChooser,
): void {
  const choice = startChoiceOf(product, today, chooser)
  if (choice === null)
    throw startRefused(ErrorCodeEnum.VALID_FROM_NOT_ALLOWED, 'This product does not let its start be chosen.')
  if (validFrom < choice.earliest)
    throw startRefused(ErrorCodeEnum.VALID_FROM_IN_PAST, 'The start cannot be in the past.')
  if (choice.latest === null || validFrom <= choice.latest) return
  throw chooser === 'customer'
    ? startRefused(ErrorCodeEnum.VALID_FROM_TOO_FAR, 'That start is further ahead than this product allows.', [
        choice.latest,
      ])
    : startRefused(ErrorCodeEnum.VALID_FROM_AFTER_END, 'That start is after the product’s last day.', [choice.latest])
}
