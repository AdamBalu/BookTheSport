import { HttpStatus } from '@nestjs/common'

import { ProductKind } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ITEMS_MAX, ITEMS_MIN } from './products.dto'
import { ProductSettings } from './products.mapper'

const MEMBERSHIP_COLUMNS = [
  'periodMonths',
  'grantsGroupId',
  'horizonDays',
  'freeTimeActivityId',
  'freeMinutesPerPeriod',
] as const satisfies readonly (keyof ProductSettings)[]

export const productInvalid = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.PRODUCT_INVALID, message)

const hasMembershipColumns = (settings: ProductSettings): boolean =>
  MEMBERSHIP_COLUMNS.some((column) => settings[column] !== null)

/** Design §2.1: which columns each kind takes (hand-SQL CHECK `product_kind_columns`). Else 400 PRODUCT_INVALID. */
export function assertKindColumns(kind: ProductKind, settings: ProductSettings): void {
  if (settings.validityMonths !== null && settings.validUntilDate !== null) {
    throw productInvalid('A product is valid for some months or until a date, not both.')
  }
  if (settings.startChoice && (kind === ProductKind.gift_voucher || settings.validUntilDate !== null)) {
    throw productInvalid('Only a pass or a membership with no fixed last day lets the customer choose its start.')
  }
  if (kind !== ProductKind.membership) {
    if (hasMembershipColumns(settings)) {
      throw productInvalid('Only a membership has a period, a customer group, a horizon or free time.')
    }
    return
  }
  if (settings.validityMonths !== null || settings.validUntilDate !== null) {
    throw productInvalid('A membership lasts its period and has no other validity.')
  }
  if (settings.periodMonths === null || settings.grantsGroupId === null) {
    throw productInvalid('A membership needs a period and a customer group.')
  }
  if ((settings.freeTimeActivityId === null) !== (settings.freeMinutesPerPeriod === null)) {
    throw productInvalid('A membership’s free time needs both an activity and its minutes.')
  }
}

/** A gift voucher has no start to choose. */
export function assertNoVoucherStart(kind: ProductKind, startChoiceDays: number | undefined): void {
  if (kind === ProductKind.gift_voucher && startChoiceDays !== undefined) {
    throw productInvalid('A gift voucher has no start to choose.')
  }
}

/** A gift voucher has no VAT rate to give: VAT follows at redemption (design §19.1 A1). */
export function assertNoVoucherVat(kind: ProductKind, vatRateBp: number | undefined): void {
  if (kind === ProductKind.gift_voucher && vatRateBp !== undefined) {
    throw productInvalid('A gift voucher has no VAT rate.')
  }
}

/** Design §2.1: a pass names 1–10 services, the other kinds none. */
export function assertItemCount(kind: ProductKind, count: number): void {
  if (kind !== ProductKind.pass) {
    if (count > 0) throw productInvalid('Only a pass has services.')
    return
  }
  if (count < ITEMS_MIN || count > ITEMS_MAX) throw productInvalid('A pass needs between 1 and 10 services.')
}
