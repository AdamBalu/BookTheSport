import { Injectable } from '@nestjs/common'

import { Prisma, Product, ProductKind, ProductStatus } from '../../../generated/prisma'
import { fromLocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { CreateProductDto, ProductDto, START_CHOICE_DAYS_DEFAULT, UpdateProductDto } from './products.dto'
import { ProductKindEnum, ProductStatusEnum } from './products.enum'

/** A product with its items and what it has sold, as every route answers it. */
export const WITH_ITEMS = {
  items: {
    orderBy: [{ activity: { sortOrder: 'asc' } }, { activityId: 'asc' }],
    include: { activity: { select: { name: true } } },
  },
  _count: { select: { passes: { where: { membershipId: null } }, memberships: true, giftVouchers: true } },
} as const satisfies Prisma.ProductInclude

export type ProductWithItems = Prisma.ProductGetPayload<{ include: typeof WITH_ITEMS }>

/** The columns an admin edits: the merged result is validated whole (design §2.1). */
export type ProductSettings = Pick<
  Product,
  | 'name'
  | 'priceMinor'
  | 'vatRateBp'
  | 'soldOnline'
  | 'soldAtDesk'
  | 'validityMonths'
  | 'validUntilDate'
  | 'periodMonths'
  | 'grantsGroupId'
  | 'horizonDays'
  | 'freeTimeActivityId'
  | 'freeMinutesPerPeriod'
  | 'voucherValueMinor'
  | 'startChoice'
  | 'startChoiceDays'
>

const KINDS: Record<ProductKind, ProductKindEnum> = {
  [ProductKind.pass]: ProductKindEnum.PASS,
  [ProductKind.membership]: ProductKindEnum.MEMBERSHIP,
  [ProductKind.gift_voucher]: ProductKindEnum.GIFT_VOUCHER,
}

const PRODUCT_KINDS: Record<ProductKindEnum, ProductKind> = {
  [ProductKindEnum.PASS]: ProductKind.pass,
  [ProductKindEnum.MEMBERSHIP]: ProductKind.membership,
  [ProductKindEnum.GIFT_VOUCHER]: ProductKind.gift_voucher,
}

const STATUSES: Record<ProductStatus, ProductStatusEnum> = {
  [ProductStatus.active]: ProductStatusEnum.ACTIVE,
  [ProductStatus.archived]: ProductStatusEnum.ARCHIVED,
}

const dateOf = (value: string | null): Date | null => (value === null ? null : fromLocalDate(value))

/** `given` when the request names the key (null included), else `current`. */
function orCurrent<T>(given: T | undefined, current: T): T {
  if (given !== undefined) return given
  return current
}

@Injectable()
export class ProductsMapper {
  mapProductToDto(product: ProductWithItems): ProductDto {
    const { passes, memberships, giftVouchers } = product._count
    return {
      id: product.id,
      kind: KINDS[product.kind],
      status: STATUSES[product.status],
      name: product.name,
      priceMinor: product.priceMinor,
      vatRateBp: product.vatRateBp,
      soldOnline: product.soldOnline,
      soldAtDesk: product.soldAtDesk,
      soldCount: passes + memberships + giftVouchers,
      validityMonths: product.validityMonths,
      validUntilDate: product.validUntilDate === null ? null : toLocalDate(product.validUntilDate),
      periodMonths: product.periodMonths,
      grantsGroupId: product.grantsGroupId,
      horizonDays: product.horizonDays,
      freeTimeActivityId: product.freeTimeActivityId,
      freeMinutesPerPeriod: product.freeMinutesPerPeriod,
      voucherValueMinor: product.voucherValueMinor,
      startChoice: product.startChoice,
      startChoiceDays: product.startChoiceDays,
      items: product.items.map((item) => ({
        activityId: item.activityId,
        activityName: item.activity.name,
        uses: item.uses,
        minutesPerUse: item.minutesPerUse,
      })),
    }
  }

  kindOfDto(kind: ProductKindEnum): ProductKind {
    return PRODUCT_KINDS[kind]
  }

  /** What was asked for, an absent field null; whether the kind takes it is the service's check. */
  createSettingsFromDto(dto: CreateProductDto): ProductSettings {
    return {
      name: dto.name,
      priceMinor: dto.priceMinor,
      vatRateBp: dto.vatRateBp ?? 0,
      soldOnline: dto.soldOnline,
      soldAtDesk: dto.soldAtDesk,
      validityMonths: dto.validityMonths ?? null,
      validUntilDate: dateOf(dto.validUntilDate ?? null),
      periodMonths: dto.periodMonths ?? null,
      grantsGroupId: dto.grantsGroupId ?? null,
      horizonDays: dto.horizonDays ?? null,
      freeTimeActivityId: dto.freeTimeActivityId ?? null,
      freeMinutesPerPeriod: dto.freeMinutesPerPeriod ?? null,
      voucherValueMinor: dto.kind === ProductKindEnum.GIFT_VOUCHER ? dto.priceMinor : null,
      startChoice: false,
      startChoiceDays: START_CHOICE_DAYS_DEFAULT,
    }
  }

  /** The product's settings with the request's keys applied; a new validity replaces the other form of it. */
  patchProductFromDto(dto: UpdateProductDto, product: Product): ProductSettings {
    const priceMinor = dto.priceMinor ?? product.priceMinor
    const { validityMonths, validUntilDate } = dto
    return {
      name: dto.name ?? product.name,
      priceMinor,
      vatRateBp: dto.vatRateBp ?? product.vatRateBp,
      soldOnline: dto.soldOnline ?? product.soldOnline,
      soldAtDesk: dto.soldAtDesk ?? product.soldAtDesk,
      validityMonths: orCurrent(validityMonths, validUntilDate ? null : product.validityMonths),
      validUntilDate:
        validUntilDate === undefined ? (validityMonths ? null : product.validUntilDate) : dateOf(validUntilDate),
      periodMonths: dto.periodMonths ?? product.periodMonths,
      grantsGroupId: dto.grantsGroupId ?? product.grantsGroupId,
      horizonDays: orCurrent(dto.horizonDays, product.horizonDays),
      freeTimeActivityId: orCurrent(dto.freeTimeActivityId, product.freeTimeActivityId),
      freeMinutesPerPeriod: orCurrent(dto.freeMinutesPerPeriod, product.freeMinutesPerPeriod),
      voucherValueMinor: product.kind === ProductKind.gift_voucher ? priceMinor : null,
      // A fixed last day leaves no start to choose, so setting one turns the choice off.
      startChoice: dto.startChoice ?? (validUntilDate ? false : product.startChoice),
      startChoiceDays: dto.startChoiceDays ?? product.startChoiceDays,
    }
  }
}
