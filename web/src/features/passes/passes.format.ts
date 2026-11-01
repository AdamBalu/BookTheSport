import { formatLocalDate } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type {
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingVoucherDto,
  ProductDatesDto,
  ShopProductDto,
} from 'src/api/model'

type Money = (amountMinor: number) => string

const MONTHS_IN_YEAR = 12
const MINUTES_IN_HOUR = 60

const present = <T>(part: T | null): part is T => part !== null

export const periodName = (months: number, t: TFunction) => {
  if (months === 1) return t('passes.period.month')
  if (months === MONTHS_IN_YEAR) return t('passes.period.year')
  return t('passes.period.months', { count: months })
}

export const renewName = (months: number, t: TFunction) => {
  if (months === 1) return t('passes.renewBy.month')
  if (months === MONTHS_IN_YEAR) return t('passes.renewBy.year')
  return t('passes.renewBy.months', { count: months })
}

// "ceny skupiny Členové a rezervace 21 dní dopředu": a group's name is all the server says of its prices.
export const membershipPerks = (
  { groupName, horizonDays }: Pick<HoldingMembershipDto, 'groupName' | 'horizonDays'>,
  t: TFunction,
) =>
  horizonDays === null
    ? t('passes.membership.group', { group: groupName })
    : t('passes.membership.groupAndHorizon', { group: groupName, count: horizonDays })

const validity = ({ validityMonths, validUntilDate }: ShopProductDto, language: string, t: TFunction) => {
  if (validUntilDate !== null)
    return t('passes.buy.validUntil', { date: formatLocalDate(validUntilDate, language, true) })
  return validityMonths === null ? null : t('passes.buy.validFor', { count: validityMonths })
}

// A row of "Koupit" (G-V5): how many uses where a pass has more than one service, how long it lasts, and what comes.
export const buyCaption = (product: ShopProductDto, language: string, t: TFunction) => {
  if (product.kind === 'membership')
    return [
      product.periodMonths === null ? null : periodName(product.periodMonths, t).toLocaleLowerCase(language),
      product.grantsGroupName === null ? null : t('passes.membership.group', { group: product.grantsGroupName }),
    ]
      .filter(present)
      .join(' · ')
  if (product.kind === 'gift_voucher')
    return [validity(product, language, t), t('passes.buy.pdf')].filter(present).join(' · ')
  const count = product.items.reduce((sum, item) => sum + item.uses, 0)
  const parts = [product.items.length > 1 ? t('passes.buy.uses', { count }) : null, validity(product, language, t)]
  return parts.filter(present).join(' · ') || t('passes.noLimit')
}

// The server's answer for the chosen day, in the words of the card.
const datesLine = ({ startsOn, endsOn }: ProductDatesDto, language: string, t: TFunction) =>
  endsOn === null
    ? t('passes.checkout.startsOn', { date: formatLocalDate(startsOn, language, true) })
    : t('passes.checkout.dates', {
        from: formatLocalDate(startsOn, language, true),
        to: formatLocalDate(endsOn, language, true),
      })

const membershipLines = (product: ShopProductDto, dates: ProductDatesDto | null, language: string, t: TFunction) => {
  const { startsOnIfBought, endsOnIfBought, grantsGroupName, horizonDays, freeMinutes } = product
  const free = () => {
    if (freeMinutes === null) return null
    return freeMinutes % MINUTES_IN_HOUR === 0
      ? t('passes.membership.freeHours', { count: freeMinutes / MINUTES_IN_HOUR })
      : t('passes.membership.freeMinutes', { count: freeMinutes })
  }
  return [
    dates !== null
      ? datesLine(dates, language, t)
      : startsOnIfBought && endsOnIfBought
        ? datesLine({ startsOn: startsOnIfBought, endsOn: endsOnIfBought, laterThanChosen: false }, language, t)
        : null,
    [
      grantsGroupName === null ? null : t('passes.checkout.group', { group: grantsGroupName }),
      horizonDays === null ? null : t('passes.membership.horizon', { count: horizonDays }),
      free(),
    ]
      .filter(present)
      .join(' · '),
  ]
}

// The product's card at checkout (G-V6): each kind's two lines. `dates` is the server's for a chosen start.
export const checkoutLines = (
  product: ShopProductDto,
  language: string,
  t: TFunction,
  dates: ProductDatesDto | null = null,
) => {
  if (product.kind === 'membership') return membershipLines(product, dates, language, t).filter(present)
  const lasts = () => {
    if (dates !== null) return datesLine(dates, language, t)
    if (product.validUntilDate !== null)
      return t('passes.checkout.validUntil', { date: formatLocalDate(product.validUntilDate, language, true) })
    return product.validityMonths === null
      ? t('passes.checkout.noLimit')
      : t('passes.checkout.validFor', { count: product.validityMonths })
  }
  if (product.kind === 'gift_voucher') return [lasts(), t('passes.checkout.voucherPdf')]
  return [
    product.items.map((item) => `${String(item.uses)}× ${item.activityName.toLocaleLowerCase(language)}`).join(', '),
    lasts(),
  ]
}

const voucherTail = (last4: string | null, text: string) => (last4 === null ? text : `••••${last4} · ${text}`)

// The line of what has ended (G-V5). Nothing is said about what expiry means.
export const endedPassLine = (pass: HoldingPassDto, language: string, t: TFunction) => {
  const left = pass.allowances.reduce((sum, { remaining }) => sum + remaining, 0)
  const all = pass.allowances.reduce((sum, { usesGranted }) => sum + usesGranted, 0)
  const until = pass.validUntil && formatLocalDate(pass.validUntil, language, true)
  if (pass.state === 'void') return t('passes.ended.void')
  if (pass.state === 'used_up') return until ? t('passes.ended.usedUpUntil', { date: until }) : t('passes.ended.usedUp')
  return t('passes.ended.expiredUses', { date: until ?? '', left, all })
}

export const endedMembershipLine = (membership: HoldingMembershipDto, language: string, t: TFunction) =>
  membership.state === 'void'
    ? t('passes.ended.void')
    : t('passes.ended.membership', { date: formatLocalDate(membership.endsOn, language, true) })

export const endedVoucherLine = (voucher: HoldingVoucherDto, language: string, t: TFunction, money: Money) => {
  if (voucher.state === 'void') return voucherTail(voucher.last4, t('passes.ended.void'))
  if (voucher.state === 'used_up') return voucherTail(voucher.last4, t('passes.ended.voucherUsedUp'))
  return voucherTail(
    voucher.last4,
    t('passes.ended.voucherExpired', {
      date: voucher.validUntil ? formatLocalDate(voucher.validUntil, language, true) : '',
      amount: money(voucher.remainingMinor),
    }),
  )
}

export const voucherLine = ({ last4, validUntil }: HoldingVoucherDto, language: string, t: TFunction) => {
  const until = validUntil && t('passes.voucher.until', { date: formatLocalDate(validUntil, language, true) })
  if (!until) return last4 === null ? null : `••••${last4}`
  return voucherTail(last4, until)
}
