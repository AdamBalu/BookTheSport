import { z } from 'zod'

import {
  creditSettingsPatchBodyExpiryMonthsMax,
  creditSettingsPatchBodyExpiryMonthsMin,
} from 'src/api/zod/credit-settings/credit-settings.zod'
import { numberText } from 'src/utils/numberInput'

const WHOLE_UNIT_MINOR = 100

export const wholeUnits = (minor: number) => minor / WHOLE_UNIT_MINOR

const wholeNumber = (text: string) => {
  const digits = numberText(text, 'whole')
  return digits === '' ? null : Number(digits)
}

// An amount as the api keeps it: the minor units of a whole, positive sum. `refusal` adds what the field's neighbours
// rule out. Messages are i18n keys.
export const amountSchema = (required: string, refusal: (minor: number) => string | null = () => null) =>
  z.string().transform((text, context) => {
    const units = wholeNumber(text)
    const minor = units === null || units === 0 ? null : units * WHOLE_UNIT_MINOR
    const message = minor === null ? required : refusal(minor)
    if (minor === null || message !== null) {
      context.addIssue({ code: 'custom', message: message ?? required })
      return z.NEVER
    }
    return minor
  })

export const monthsSchema = z.string().transform((text, context) => {
  const months = wholeNumber(text)
  if (
    months === null ||
    months < creditSettingsPatchBodyExpiryMonthsMin ||
    months > creditSettingsPatchBodyExpiryMonthsMax
  ) {
    context.addIssue({ code: 'custom', message: 'creditSettings.expiry.range' })
    return z.NEVER
  }
  return months
})
