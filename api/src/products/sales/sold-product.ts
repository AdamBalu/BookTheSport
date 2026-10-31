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
