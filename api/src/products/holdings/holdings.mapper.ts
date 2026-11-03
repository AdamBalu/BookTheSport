import { Injectable } from '@nestjs/common'

import { Prisma, Product, ProductKind } from '../../../generated/prisma'
import { LocalDate, localPartsOf, subtractMonths, toLocalDate } from '../../catalogue/availability/local-time'
import { ProductKindEnum } from '../catalogue/products.enum'
import { periodMonthsOf } from '../memberships/membership-dates'
import { usedThroughBooking } from '../passes/pass-uses.service'
import { SoldProduct } from '../sales/sold-product'
import {
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingsDto,
  HoldingVoucherDto,
  ImportedVoucherDto,
  ShopProductDto,
} from './holdings.dto'
import { HoldingMembershipStateEnum, HoldingPassStateEnum, HoldingVoucherStateEnum } from './holdings.enum'

/** What a card shows of a pass: the name as sold is its line's label; a free-time pass has no line. */
export const HELD_PASS = {
  product: { select: { name: true } },
  orderLine: { select: { label: true } },
  allowances: {
    orderBy: [{ activity: { sortOrder: 'asc' } }, { activityId: 'asc' }],
    include: {
      activity: { select: { name: true, bookable: true, archivedAt: true } },
      uses: { select: { delta: true, createdAt: true } },
    },
  },
} as const satisfies Prisma.PassInclude

export const HELD_MEMBERSHIP = {
  product: { include: { grantsGroup: { select: { name: true, archivedAt: true } } } },
  orderLine: { select: { label: true } },
} as const satisfies Prisma.MembershipInclude

export const HELD_VOUCHER = {
  product: { select: { name: true } },
  orderLine: { select: { label: true } },
} as const satisfies Prisma.GiftVoucherInclude

type HeldPass = Prisma.PassGetPayload<{ include: typeof HELD_PASS }>
type HeldMembership = Prisma.MembershipGetPayload<{ include: typeof HELD_MEMBERSHIP }>
type HeldVoucher = Prisma.GiftVoucherGetPayload<{ include: typeof HELD_VOUCHER }>

const KINDS: Record<ProductKind, ProductKindEnum> = {
  [ProductKind.pass]: ProductKindEnum.PASS,
  [ProductKind.membership]: ProductKindEnum.MEMBERSHIP,
  [ProductKind.gift_voucher]: ProductKindEnum.GIFT_VOUCHER,
}

const dateOrNull = (value: Date | null): string | null => (value === null ? null : toLocalDate(value))
const nameOf = (held: { orderLine: { label: string | null } | null; product: Pick<Product, 'name'> }): string =>
  held.orderLine?.label ?? held.product.name

export interface HoldingsClock {
  today: LocalDate
  tz: string
}

/**
 * How a pass reads now. `reservationsOn`: with Rezervace off no allowance reads bookable, and the column stays (§2, 16);
 * an archived service never does either (`usedThroughBooking`).
 */
interface PassExtra extends HoldingsClock {
  passBalances: Map<string, number>
  reservationsOn: boolean
}

/** One holding with what it sorts by: whether it can still be used, and the day that decides its place. */
interface Placed<T> {
  dto: T
  live: boolean
  /** The day it ends (usable) or ended; null is a holding with no end. */
  end: LocalDate | null
}

/** Live first, soonest end first and no end last; then the 12 months' ended ones, newest first. Older ones drop out. */
function arranged<T>(rows: Placed<T>[], today: LocalDate): T[] {
  const cut = subtractMonths(today, 12)
  const live = rows
    .filter((row) => row.live)
    .sort((a, b) => (a.end ?? '9999-12-31').localeCompare(b.end ?? '9999-12-31'))
  const ended = rows
    .filter((row) => !row.live && (row.end === null || row.end >= cut))
    .sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''))
  return [...live, ...ended].map((row) => row.dto)
}

/** Passes design §7: what a customer holds, and what is for sale. Never touches the database. */
@Injectable()
export class HoldingsMapper {
  mapHoldingsToDto(
    rows: { passes: HeldPass[]; memberships: HeldMembership[]; vouchers: HeldVoucher[] },
    extra: PassExtra & {
      balances: Map<string, number>
      renewable: (productId: string) => boolean
    },
  ): HoldingsDto {
    return {
      passes: arranged(
        rows.passes.map((pass) => this.placePass(pass, extra)),
        extra.today,
      ),
      memberships: arranged(
        rows.memberships.map((membership) => this.placeMembership(membership, extra)),
        extra.today,
      ),
      vouchers: arranged(
        rows.vouchers.map((voucher) => this.placeVoucher(voucher, extra)),
        extra.today,
      ),
    }
  }

  mapPassToDto(pass: HeldPass, extra: PassExtra): HoldingPassDto {
    return this.placePass(pass, extra).dto
  }

  mapMembershipToDto(membership: HeldMembership, clock: HoldingsClock): HoldingMembershipDto {
    return this.placeMembership(membership, { ...clock, renewable: () => false }).dto
  }

  mapVoucherToDto(voucher: HeldVoucher, clock: HoldingsClock & { balances: Map<string, number> }): HoldingVoucherDto {
    return this.placeVoucher(voucher, clock).dto
  }

  mapImportedVoucherToDto(voucher: HeldVoucher, remainingMinor: number): ImportedVoucherDto {
    return {
      id: voucher.id,
      name: nameOf(voucher),
      last4: voucher.codeLast4,
      remainingMinor,
      validUntil: dateOrNull(voucher.validUntil),
    }
  }

  mapShopProductToDto(
    product: SoldProduct,
    extra: {
      renewsMembershipId: string | null
      dates: { startsOn: LocalDate; endsOn: LocalDate } | null
      startChoice: { earliest: LocalDate; latest: LocalDate | null } | null
    },
  ): ShopProductDto {
    return {
      id: product.id,
      kind: KINDS[product.kind],
      name: product.name,
      priceMinor: product.priceMinor,
      validityMonths: product.validityMonths,
      validUntilDate: dateOrNull(product.validUntilDate),
      periodMonths: product.periodMonths,
      items: product.items.map((item) => ({
        activityId: item.activityId,
        activityName: item.activity.name,
        uses: item.uses,
        minutesPerUse: item.minutesPerUse,
      })),
      grantsGroupName: product.grantsGroup?.name ?? null,
      horizonDays: product.horizonDays,
      freeMinutes: product.freeMinutesPerPeriod,
      voucherValueMinor: product.voucherValueMinor,
      renewsMembershipId: extra.renewsMembershipId,
      startChoice: extra.startChoice,
      startsOnIfBought: extra.dates?.startsOn ?? null,
      endsOnIfBought: extra.dates?.endsOn ?? null,
    }
  }

  private placePass(pass: HeldPass, { today, tz, passBalances, reservationsOn }: PassExtra): Placed<HoldingPassDto> {
    const allowances = pass.allowances.map((allowance) => ({
      id: allowance.id,
      activityId: allowance.activityId,
      activityName: allowance.activity.name,
      bookable: usedThroughBooking(allowance.activity, reservationsOn),
      usesGranted: allowance.usesGranted,
      remaining: allowance.uses.reduce((sum, use) => sum + use.delta, allowance.usesGranted),
      minutesPerUse: allowance.minutesPerUse,
    }))
    const validFrom = toLocalDate(pass.validFrom)
    const validUntil = dateOrNull(pass.validUntil)
    const usedUp = allowances.every((allowance) => allowance.remaining === 0)
    const state = pass.voidedAt
      ? HoldingPassStateEnum.VOID
      : usedUp
        ? HoldingPassStateEnum.USED_UP
        : validUntil !== null && validUntil < today
          ? HoldingPassStateEnum.EXPIRED
          : validFrom > today
            ? HoldingPassStateEnum.UPCOMING
            : HoldingPassStateEnum.USABLE
    const lastUse = pass.allowances
      .flatMap((allowance) => allowance.uses.map((use) => use.createdAt.getTime()))
      .reduce((latest, at) => Math.max(latest, at), pass.createdAt.getTime())
    return {
      dto: {
        id: pass.id,
        name: nameOf(pass),
        validFrom,
        validUntil,
        state,
        fromMembership: pass.membershipId !== null,
        refundable:
          pass.voidedAt === null &&
          pass.membershipId === null &&
          pass.orderLineId !== null &&
          (passBalances.get(pass.id) ?? 0) > 0,
        importedVoidable:
          pass.voidedAt === null &&
          pass.membershipId === null &&
          pass.orderLineId === null &&
          ((passBalances.get(pass.id) ?? 0) > 0 || !usedUp),
        allowances,
      },
      live: state === HoldingPassStateEnum.USABLE || state === HoldingPassStateEnum.UPCOMING,
      end: pass.voidedAt
        ? localPartsOf(pass.voidedAt, tz).date
        : state === HoldingPassStateEnum.USED_UP
          ? localPartsOf(new Date(lastUse), tz).date
          : validUntil,
    }
  }

  private placeMembership(
    membership: HeldMembership,
    { today, tz, renewable }: HoldingsClock & { renewable: (productId: string) => boolean },
  ): Placed<HoldingMembershipDto> {
    const startsOn = toLocalDate(membership.startsOn)
    const endsOn = toLocalDate(membership.endsOn)
    const state = membership.voidedAt
      ? HoldingMembershipStateEnum.VOID
      : endsOn < today
        ? HoldingMembershipStateEnum.ENDED
        : startsOn > today
          ? HoldingMembershipStateEnum.UPCOMING
          : HoldingMembershipStateEnum.ACTIVE
    const live = state === HoldingMembershipStateEnum.ACTIVE || state === HoldingMembershipStateEnum.UPCOMING
    return {
      dto: {
        id: membership.id,
        name: nameOf(membership),
        periodMonths: periodMonthsOf(startsOn, endsOn),
        startsOn,
        endsOn,
        state,
        groupName: membership.product.grantsGroup?.name ?? '',
        horizonDays: membership.horizonDays,
        freeMinutes: membership.freeMinutesPerPeriod,
        renewProductId:
          state !== HoldingMembershipStateEnum.VOID && renewable(membership.productId) ? membership.productId : null,
        importedVoidable: membership.voidedAt === null && membership.orderLineId === null,
      },
      live,
      end: membership.voidedAt ? localPartsOf(membership.voidedAt, tz).date : endsOn,
    }
  }

  private placeVoucher(
    voucher: HeldVoucher,
    { today, tz, balances }: HoldingsClock & { balances: Map<string, number> },
  ): Placed<HoldingVoucherDto> {
    const validUntil = dateOrNull(voucher.validUntil)
    const remainingMinor = balances.get(voucher.id) ?? 0
    const state = voucher.voidedAt
      ? HoldingVoucherStateEnum.VOID
      : voucher.codeHash === null
        ? HoldingVoucherStateEnum.PREPARING
        : remainingMinor === 0
          ? HoldingVoucherStateEnum.USED_UP
          : validUntil !== null && validUntil < today
            ? HoldingVoucherStateEnum.EXPIRED
            : HoldingVoucherStateEnum.USABLE
    const live = state === HoldingVoucherStateEnum.USABLE || state === HoldingVoucherStateEnum.PREPARING
    return {
      dto: {
        id: voucher.id,
        name: nameOf(voucher),
        last4: voucher.codeLast4,
        faceValueMinor: voucher.faceValueMinor,
        remainingMinor,
        validUntil,
        state,
        hasPdf: voucher.documentId !== null,
      },
      live,
      end: voucher.voidedAt
        ? localPartsOf(voucher.voidedAt, tz).date
        : state === HoldingVoucherStateEnum.USED_UP
          ? localPartsOf(voucher.updatedAt, tz).date
          : validUntil,
    }
  }
}
