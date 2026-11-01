import { formatDate, formatDayMonth } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { formatMoney, MINOR_PER_MAJOR, moneyInput } from 'src/utils/money'
import { formatPercent } from 'src/utils/percent'

import type { TFunction } from 'i18next'
import type { DiscountCodeDto, ProductDto, ProductKind } from 'src/api/model'

const SEPARATOR = ' · '
const NO_BREAK_SPACE = ' '
const THOUSANDS = /\B(?=(\d{3})+(?!\d))/g

export const MINUTES_PER_HOUR = 60
// The api's whole lists: sports and customer groups are few, each made by hand.
export const WHOLE_LIST = { pageSize: 200 }

export const VALIDITY_MONTHS = [1, 3, 6, 12] as const
export const PERIOD_MONTHS = [1, 12] as const
export type ValidityMonths = (typeof VALIDITY_MONTHS)[number]

// The dropdown's text as the month count it stands for.
export const monthsOf = <M extends number>(known: readonly M[], text: string) =>
  known.find((months) => String(months) === text)

// What "Platnost od koupě" offers (D5).
export const NO_VALIDITY = 'none'
export const UNTIL_DATE = 'date'
export const validityOptions = (t: TFunction) => [
  { value: NO_VALIDITY, label: t('products.validity.none') },
  ...VALIDITY_MONTHS.map((months) => ({ value: String(months), label: t('products.months', { count: months }) })),
  { value: UNTIL_DATE, label: t('products.validity.date') },
]

// A price as its field shows it at rest ("3 200"), in every language with the space the field reads back.
export const moneyFieldText = (minor: number, locale: string) => {
  const text = moneyInput(minor, locale)
  const fraction = text.length - (minor % MINOR_PER_MAJOR === 0 ? 0 : 3)
  return text.slice(0, fraction).replace(THOUSANDS, NO_BREAK_SPACE) + text.slice(fraction)
}

export const hoursFieldText = (minutes: number, locale: string) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(minutes / MINUTES_PER_HOUR)

const usesLine = (product: ProductDto) =>
  product.items.map((item) => `${String(item.uses)}× ${item.activityName.toLocaleLowerCase()}`).join(', ')

const validityText = (product: ProductDto, language: string, t: TFunction) => {
  if (product.validUntilDate !== null)
    return t('products.validity.until', { date: formatDate(dayjs(product.validUntilDate), language) })
  return product.validityMonths === null
    ? t('products.validity.noLimit')
    : t('products.months', { count: product.validityMonths })
}

const deskOnly = (product: ProductDto) => product.soldAtDesk && !product.soldOnline

// The list's caption per kind (G-V4, G-V1, G-V2): a pass of several services has no room for its validity.
export const productCaption = (product: ProductDto, groupName: string | undefined, language: string, t: TFunction) => {
  if (product.kind === 'membership')
    return [t('products.months', { count: product.periodMonths ?? 0 }), groupName].filter(Boolean).join(SEPARATOR)
  if (product.kind === 'gift_voucher') {
    if (product.validUntilDate !== null) return validityText(product, language, t)
    return product.validityMonths === null
      ? t('products.validity.noLimit')
      : t('products.voucherValidFor', { period: t('products.months', { count: product.validityMonths }) })
  }
  const services = deskOnly(product) ? t('products.deskOnly') : usesLine(product)
  return product.items.length > 1 && !deskOnly(product)
    ? services
    : [services, validityText(product, language, t).toLocaleLowerCase(language)].join(SEPARATOR)
}

export const archivedCaption = (product: ProductDto, t: TFunction) =>
  [product.kind === 'pass' ? usesLine(product) : product.name, t('products.sold', { count: product.soldCount })].join(
    SEPARATOR,
  )

export const isOnSale = (product: ProductDto) => product.soldOnline || product.soldAtDesk

export const KIND_KEY: Record<ProductKind, 'pass' | 'membership' | 'voucher'> = {
  pass: 'pass',
  membership: 'membership',
  gift_voucher: 'voucher',
}

export const discountText = (code: DiscountCodeDto, currency: string, locale: string) =>
  code.kind === 'percent' ? formatPercent(code.value, locale) : formatMoney(code.value, currency, locale)

const codeDates = ({ validFrom, validTo }: DiscountCodeDto, language: string, t: TFunction) => {
  if (validFrom !== null && validTo !== null)
    return `${formatDayMonth(dayjs(validFrom), language)}–${formatDate(dayjs(validTo), language)}`
  if (validTo !== null) return t('products.codes.until', { date: formatDate(dayjs(validTo), language) })
  return validFrom === null ? null : t('products.codes.from', { date: formatDate(dayjs(validFrom), language) })
}

export const codeWhat = (code: DiscountCodeDto, currency: string, language: string, t: TFunction) =>
  [discountText(code, currency, language), code.activityName ?? t('products.codes.allSports')].join(SEPARATOR)

export const codeCaption = (code: DiscountCodeDto, currency: string, language: string, t: TFunction) =>
  [codeWhat(code, currency, language, t), codeDates(code, language, t)].filter(Boolean).join(SEPARATOR)

export const codeUsage = (code: DiscountCodeDto, t: TFunction) =>
  code.maxUses === null
    ? t('products.codes.used', { count: code.usedCount })
    : t('products.codes.usedOf', { count: code.usedCount, limit: code.maxUses })
