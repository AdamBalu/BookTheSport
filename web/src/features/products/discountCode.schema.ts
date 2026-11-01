import { z } from 'zod'

import {
  discountCodesCreateBodyMaxUsesMax,
  discountCodesCreateBodyPrefixRegExp,
  discountCodesCreateBodyValueMax,
} from 'src/api/zod/discount-codes/discount-codes.zod'
import { type AmountIssue, amountIssue, parseMoney } from 'src/utils/money'
import { BASIS_POINTS_PER_PERCENT } from 'src/utils/percent'

import type { CreateDiscountCodeDto, DiscountKind } from 'src/api/model'

const WHOLE_NUMBER = /^\d+$/
const MAX_PERCENT = 100
const ALL_SPORTS = 'all'

const limitOf = (text: string) => {
  const limit = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  return limit >= 1 && limit <= discountCodesCreateBodyMaxUsesMax ? limit : null
}

// "Limit použití": blank is no limit, and it can never fall below the uses so far (G-V3).
export const limitSchema = (usedCount: number) =>
  z.string().transform((text, context) => {
    if (text.trim() === '') return null
    const limit = limitOf(text)
    if (limit !== null && limit >= usedCount) return limit
    context.addIssue({
      code: 'custom',
      message: limit === null ? 'products.codes.limitInvalid' : 'products.codes.limitBelowUses',
    })
    return z.NEVER
  })

// Basis points and minor units both read a typed "10" as 1000.
const valueOf = (text: string) => parseMoney(text) ?? 0

const VALUE_COPY: Record<Exclude<AmountIssue, 'tooLarge'>, string> = {
  empty: 'products.codes.valueRequired',
  malformed: 'products.codes.valueInvalid',
  zero: 'products.codes.valueZero',
}

const valueIssue = (kind: DiscountKind, text: string, amountTooLarge: string) => {
  const top = kind === 'percent' ? MAX_PERCENT * BASIS_POINTS_PER_PERCENT : discountCodesCreateBodyValueMax
  const issue = amountIssue(text, top)
  if (issue === null) return null
  if (issue !== 'tooLarge') return VALUE_COPY[issue]
  return kind === 'percent' ? 'products.codes.percentTooLarge' : amountTooLarge
}

// `amountTooLarge` is written out already, with the limit in the centre's currency.
export const newCodeSchema = (amountTooLarge: string) =>
  z
    .object({
      prefix: z.string().refine((text) => text === '' || discountCodesCreateBodyPrefixRegExp.test(text), {
        message: 'products.codes.prefixInvalid',
      }),
      kind: z.enum(['percent', 'amount']),
      value: z.string(),
      activityId: z.string(),
      validFrom: z.string(),
      validTo: z.string(),
      maxUses: z.string(),
      maxUsesPerCustomer: z.string(),
    })
    .superRefine((values, context) => {
      const issue = (path: string, message: string) => {
        context.addIssue({ code: 'custom', path: [path], message })
      }
      const value = valueIssue(values.kind, values.value, amountTooLarge)
      if (value) issue('value', value)
      if (values.validFrom !== '' && values.validTo !== '' && values.validFrom > values.validTo)
        issue('validTo', 'products.codes.windowInvalid')
      for (const name of ['maxUses', 'maxUsesPerCustomer'] as const) {
        if (values[name].trim() !== '' && limitOf(values[name]) === null) issue(name, 'products.codes.limitInvalid')
      }
    })
export type NewCodeValues = z.input<ReturnType<typeof newCodeSchema>>

export const NEW_CODE_DEFAULTS: NewCodeValues = {
  prefix: '',
  kind: 'percent',
  value: '',
  activityId: ALL_SPORTS,
  validFrom: '',
  validTo: '',
  maxUses: '',
  maxUsesPerCustomer: '',
}

export const ALL_SPORTS_OPTION = ALL_SPORTS

export const newCodeBody = (values: NewCodeValues): CreateDiscountCodeDto => {
  const maxUses = limitOf(values.maxUses)
  const maxUsesPerCustomer = limitOf(values.maxUsesPerCustomer)
  return {
    kind: values.kind,
    value: valueOf(values.value),
    ...(values.prefix !== '' && { prefix: values.prefix }),
    ...(values.activityId !== ALL_SPORTS && { activityId: values.activityId }),
    ...(values.validFrom !== '' && { validFrom: values.validFrom }),
    ...(values.validTo !== '' && { validTo: values.validTo }),
    ...(maxUses !== null && { maxUses }),
    ...(maxUsesPerCustomer !== null && { maxUsesPerCustomer }),
  }
}
