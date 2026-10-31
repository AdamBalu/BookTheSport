import { z } from 'zod'

import {
  benefitProvidersCreateBodyMarkMax,
  benefitProvidersCreateBodyNameMax,
  benefitProvidersSetCoverageBodyMinutesPerCardMax,
} from 'src/api/zod/benefit-providers/benefit-providers.zod'
import { plainName } from 'src/utils/plainText'

// Minutes as typed: bare, or with the unit both languages write the same ("30", "30 min").
const MINUTES = /^(\d+)\s*(?:min)?$/iu

export const providerNameSchema = plainName(benefitProvidersCreateBodyNameMax)
export const providerMarkSchema = plainName(benefitProvidersCreateBodyMarkMax)

// A coverage cell as typed: empty clears the coverage, anything else is the minutes of one card.
export const coverageSchema = z.string().transform((text, context) => {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const minutes = Number(MINUTES.exec(trimmed)?.[1] ?? 0)
  if (minutes >= 1 && minutes <= benefitProvidersSetCoverageBodyMinutesPerCardMax) return minutes
  context.addIssue({ code: 'custom', message: 'benefitCards.coverage.invalid' })
  return z.NEVER
})

export const addProviderSchema = z.object({ name: providerNameSchema, mark: providerMarkSchema })
export type AddProviderValues = z.infer<typeof addProviderSchema>
