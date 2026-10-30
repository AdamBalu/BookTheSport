import { z } from 'zod'

import {
  PlatformCentresCreateBody,
  platformCentresCreateBodyAddressCityMax,
  platformCentresCreateBodyAddressPostalCodeMax,
  platformCentresCreateBodyAddressStreetMax,
  platformCentresCreateBodyCustomDomainMax,
  platformCentresCreateBodyCustomDomainRegExp,
  platformCentresCreateBodyFirstAdminEmailMax,
  platformCentresCreateBodyNameMax,
  platformCentresCreateBodySlugRegExp,
} from 'src/api/zod/platform/platform.zod'
import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'
import { plainEmail } from 'src/utils/plainEmail'
import { plainText } from 'src/utils/plainText'

import type { CreateCentreDto, ErrorCode } from 'src/api/model'

// The site-details address rules (plain text within the api's bounds), here required.
const requiredText = (max: number) => z.string().trim().min(1, 'validation.required').pipe(plainText(max))

const DOMAIN_MODES = ['subdomain', 'custom'] as const
export type DomainMode = (typeof DOMAIN_MODES)[number]

// Derived from the generated create body; the custom domain is an addition to the subdomain (screen-platform-centres).
export const createCentreSchema = PlatformCentresCreateBody.pick({
  currency: true,
  defaultLanguage: true,
  timezone: true,
})
  .extend({
    name: requiredText(platformCentresCreateBodyNameMax),
    addressStreet: requiredText(platformCentresCreateBodyAddressStreetMax),
    addressPostalCode: requiredText(platformCentresCreateBodyAddressPostalCodeMax),
    addressCity: requiredText(platformCentresCreateBodyAddressCityMax),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, 'validation.required')
      .regex(platformCentresCreateBodySlugRegExp, 'platform.create.subdomainFormat'),
    domainMode: z.enum(DOMAIN_MODES),
    customDomain: z.string().trim().toLowerCase(),
    firstAdminEmail: z
      .string()
      .trim()
      .min(1, 'validation.required')
      .max(platformCentresCreateBodyFirstAdminEmailMax, 'validation.tooLong')
      .pipe(plainEmail),
  })
  .superRefine(({ domainMode, customDomain }, context) => {
    if (domainMode !== 'custom') return
    const message =
      customDomain === ''
        ? 'validation.required'
        : customDomain.length > platformCentresCreateBodyCustomDomainMax
          ? 'validation.tooLong'
          : platformCentresCreateBodyCustomDomainRegExp.test(customDomain)
            ? null
            : 'platform.create.domainFormat'
    if (message) context.addIssue({ code: 'custom', path: ['customDomain'], message })
  })
export type CreateCentreValues = z.infer<typeof createCentreSchema>

export const CREATE_CENTRE_DEFAULTS: CreateCentreValues = {
  name: '',
  addressStreet: '',
  addressPostalCode: '',
  addressCity: '',
  slug: '',
  domainMode: 'subdomain',
  customDomain: '',
  firstAdminEmail: '',
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
}

export const toCreateCentreDto = ({ domainMode, customDomain, ...values }: CreateCentreValues): CreateCentreDto => ({
  ...values,
  customDomain: domainMode === 'custom' ? customDomain : null,
})

type CreateCentreField = keyof CreateCentreValues
export type FieldError = { field: CreateCentreField; message: string }

const FIELD_OF_CODE: Partial<Record<ErrorCode, CreateCentreField>> = {
  CENTRE_SLUG_TAKEN: 'slug',
  CENTRE_SLUG_RESERVED: 'slug',
  CENTRE_DOMAIN_TAKEN: 'customDomain',
  CENTRE_DOMAIN_NOT_ALLOWED: 'customDomain',
}
const FIELDS = new Set<string>(Object.keys(CREATE_CENTRE_DEFAULTS))

// The api's refusals that belong to one field, as that field's message; [] means a toast says it.
export const createCentreFieldErrors = (error: unknown): FieldError[] => {
  const code = apiErrorCode(error)
  if (code === null) return []
  const field = FIELD_OF_CODE[code]
  if (field) return [{ field, message: `errors.${code}` }]
  if (code !== 'VALIDATION_FAILED') return []
  // class-validator details start with the property: "slug must match …".
  return apiErrorDetails(error).flatMap((detail) => {
    const property = detail.split(' ', 1)[0] ?? ''
    return FIELDS.has(property) ? [{ field: property as CreateCentreField, message: 'errors.VALIDATION_FAILED' }] : []
  })
}
