import { z } from 'zod'

import {
  creditSettingsPatchBodyCustomMaxMinorMax,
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

export const AMOUNT_MAX_MINOR = creditSettingsPatchBodyCustomMaxMinorMax

// An amount as the api keeps it: the minor units of a whole, positive sum. `refusal` adds what the field's neighbours
// rule out. Messages are i18n keys, except `tooLarge`, already written out with its amount.
export const amountSchema = (required: string, tooLarge: string, refusal: (minor: number) => string | null) =>
  z.string().transform((text, context) => {
    const units = wholeNumber(text)
    const minor = (units ?? 0) * WHOLE_UNIT_MINOR
    const message = () => {
      if (units === null) return required
      if (units === 0) return 'creditSettings.amountZero'
      return minor > AMOUNT_MAX_MINOR ? tooLarge : refusal(minor)
    }
    const refused = message()
    if (refused === null) return minor
    context.addIssue({ code: 'custom', message: refused })
    return z.NEVER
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
