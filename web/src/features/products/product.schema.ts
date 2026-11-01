import { z } from 'zod'

import {
  ProductsCreateBody,
  productsCreateBodyFreeMinutesPerPeriodMax,
  productsCreateBodyHorizonDaysMax,
  productsCreateBodyItemsItemUsesMax,
  productsCreateBodyNameMax,
  productsCreateBodyPeriodMonthsMax,
  productsCreateBodyPriceMinorMax,
  productsUpdateBodyStartChoiceDaysMax,
} from 'src/api/zod/products/products.zod'
import { type AmountIssue, amountIssue, MINOR_PER_MAJOR, parseMoney } from 'src/utils/money'
import { plainName } from 'src/utils/plainText'

import {
  MINUTES_PER_HOUR,
  monthsOf,
  NO_VALIDITY,
  UNTIL_DATE,
  VALIDITY_MONTHS,
  type ValidityMonths,
} from './products.format'

import type {
  CreateProductDto,
  ProductItemDto,
  ProductItemInputDto,
  ProductKind,
  UpdateProductDto,
} from 'src/api/model'

const WHOLE_NUMBER = /^\d+$/

export const productNameSchema = z
  .string()
  .refine((name) => name.trim() !== '', 'products.nameRequired')
  .pipe(plainName(productsCreateBodyNameMax))

// A message for each way a typed price can be wrong: i18n keys, except the limit, already written out with its amount.
export type PriceCopy = Record<AmountIssue, string>

const priceIssue = (text: string) => amountIssue(text, productsCreateBodyPriceMinorMax)

const priceOf = (text: string) => (priceIssue(text) === null ? parseMoney(text) : null)

// The field's text as the price it stands for, in minor units (NFR-9).
export const productPriceSchema = (copy: PriceCopy) =>
  z.string().transform((text, context) => {
    const minor = priceOf(text)
    if (minor !== null) return minor
    context.addIssue({ code: 'custom', message: copy[priceIssue(text) ?? 'malformed'] })
    return z.NEVER
  })

export const usesOf = (text: string) => {
  const uses = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  return uses >= 1 && uses <= productsCreateBodyItemsItemUsesMax ? uses : null
}

const periodOf = (text: string) => {
  const months = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  return months >= 1 && months <= productsCreateBodyPeriodMonthsMax ? months : null
}

export const periodSchema = z.string().transform((text, context) => {
  const months = periodOf(text)
  if (months !== null) return months
  context.addIssue({ code: 'custom', message: 'products.membership.periodInvalid' })
  return z.NEVER
})

// A blank field is no limit: nothing beyond the activity's own horizon.
export const horizonSchema = z.string().transform((text, context) => {
  if (text.trim() === '') return null
  const days = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  if (days >= 1 && days <= productsCreateBodyHorizonDaysMax) return days
  context.addIssue({ code: 'custom', message: 'products.membership.horizonInvalid' })
  return z.NEVER
})

// How far ahead a customer may choose a start.
export const startChoiceDaysSchema = z.string().transform((text, context) => {
  const days = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  if (days >= 1 && days <= productsUpdateBodyStartChoiceDaysMax) return days
  context.addIssue({ code: 'custom', message: 'products.startChoice.daysInvalid' })
  return z.NEVER
})

// parseMoney reads hours as hundredths, like the minor units of an amount.
const FREE_HOURS_MAX = Math.floor((productsCreateBodyFreeMinutesPerPeriodMax * MINOR_PER_MAJOR) / MINUTES_PER_HOUR)

const HOURS_COPY: Record<AmountIssue, string> = {
  empty: 'products.membership.hoursRequired',
  malformed: 'products.membership.hoursInvalid',
  zero: 'products.membership.hoursZero',
  tooLarge: 'products.membership.hoursTooLarge',
}

// The hours as the minutes the api keeps; a half hour is a value, so a decimal is fine.
export const freeHoursSchema = z.string().transform((text, context) => {
  const issue = amountIssue(text, FREE_HOURS_MAX)
  const hundredths = parseMoney(text)
  if (issue === null && hundredths !== null) return Math.round((hundredths * MINUTES_PER_HOUR) / MINOR_PER_MAJOR)
  context.addIssue({ code: 'custom', message: HOURS_COPY[issue ?? 'malformed'] })
  return z.NEVER
})

export const newProductSchema = (priceCopy: PriceCopy) =>
  ProductsCreateBody.pick({ soldOnline: true, soldAtDesk: true })
    .extend({
      kind: ProductsCreateBody.shape.kind,
      name: productNameSchema,
      price: z.string(),
      vatRate: z.string().nullable(),
      validity: z.string(),
      untilDate: z.string(),
      period: z.string(),
      groupId: z.string().nullable(),
      items: z.array(z.object({ activityId: z.string().nullable(), uses: z.string() })),
    })
    .superRefine((values, context) => {
      const issue = (path: (string | number)[], message: string) => {
        context.addIssue({ code: 'custom', path, message })
      }
      const price = priceIssue(values.price)
      if (price !== null) issue(['price'], priceCopy[price])
      if (values.kind !== 'gift_voucher' && values.vatRate === null) issue(['vatRate'], 'products.vatRequired')
      if (values.kind !== 'membership' && values.validity === UNTIL_DATE && values.untilDate === '')
        issue(['untilDate'], 'products.validity.dateRequired')
      if (values.kind === 'membership' && periodOf(values.period) === null)
        issue(['period'], 'products.membership.periodInvalid')
      if (values.kind === 'membership' && values.groupId === null)
        issue(['groupId'], 'products.membership.groupRequired')
      if (values.kind !== 'pass') return
      values.items.forEach((item, index) => {
        if (item.activityId === null) issue(['items', index, 'activityId'], 'products.items.activityRequired')
        if (usesOf(item.uses) === null)
          issue(
            ['items', index, 'uses'],
            item.uses.trim() === '' ? 'products.items.usesRequired' : 'products.items.usesInvalid',
          )
      })
    })
export type NewProductValues = z.input<ReturnType<typeof newProductSchema>>

export const newProductDefaults = (kind: ProductKind): NewProductValues => ({
  kind,
  name: '',
  price: '',
  vatRate: null,
  validity: NO_VALIDITY,
  untilDate: '',
  period: '12',
  groupId: null,
  items: [{ activityId: null, uses: '' }],
  soldOnline: true,
  soldAtDesk: true,
})

const validityBody = ({ validity, untilDate }: NewProductValues) => {
  if (validity === NO_VALIDITY) return {}
  return validity === UNTIL_DATE
    ? { validUntilDate: untilDate }
    : { validityMonths: monthsOf(VALIDITY_MONTHS, validity) }
}

export const newProductBody = (values: NewProductValues): CreateProductDto => {
  const base = {
    kind: values.kind,
    name: values.name.normalize('NFC').trim(),
    priceMinor: priceOf(values.price) ?? 0,
    soldOnline: values.soldOnline,
    soldAtDesk: values.soldAtDesk,
  }
  const vatRateBp = Number(values.vatRate)
  if (values.kind === 'gift_voucher') return { ...base, ...validityBody(values) }
  if (values.kind === 'membership')
    return {
      ...base,
      vatRateBp,
      periodMonths: periodOf(values.period) ?? 0,
      grantsGroupId: values.groupId ?? '',
    }
  return {
    ...base,
    vatRateBp,
    ...validityBody(values),
    items: values.items.map((item) => ({ activityId: item.activityId ?? '', uses: usesOf(item.uses) ?? 0 })),
  }
}

// What a validity choice sends: a new form replaces the other, and `null` is none.
export type ValidityValue = { months: ValidityMonths | null } | { date: string }

export const validityPatch = (value: ValidityValue): UpdateProductDto =>
  'date' in value ? { validUntilDate: value.date } : { validityMonths: value.months, validUntilDate: null }

export type ItemRowValues = { key: string; activityId: string | null; uses: string }

export const itemRowsOf = (items: readonly ProductItemDto[]): ItemRowValues[] =>
  items.map(({ activityId, uses }) => ({ key: activityId, activityId, uses: String(uses) }))

// The list to save, or null while a row is not finished.
export const completeItems = (rows: readonly ItemRowValues[]): ProductItemInputDto[] | null => {
  const items = rows.map(({ activityId, uses }) => ({ activityId, uses: usesOf(uses) }))
  return items.every((item) => item.activityId !== null && item.uses !== null) && items.length > 0
    ? items.map((item) => ({ activityId: item.activityId ?? '', uses: item.uses ?? 0 }))
    : null
}
