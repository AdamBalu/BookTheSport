import { z } from 'zod'

import {
  companyPatchBodyDicRegExp,
  companyPatchBodyIcoRegExp,
  companyPatchBodyLegalNameMax,
  companyPatchNumberSeriesBodyNextNumberMax,
} from 'src/api/zod/centre-company/centre-company.zod'
import {
  PaymentGatewayPutBody,
  paymentGatewayPutBodyMerchantIdRegExp,
  paymentGatewayPutBodySecretMax,
} from 'src/api/zod/payment-gateway/payment-gateway.zod'
import { plainName } from 'src/utils/plainText'

const orNull = (text: string) => (text === '' ? null : text)

// A field the api keeps as null when empty.
const optional = (pattern: RegExp, message: string) =>
  z
    .string()
    .transform((text) => text.trim().toUpperCase())
    .refine((text) => text === '' || pattern.test(text), message)
    .transform(orNull)

export const legalNameSchema = z
  .string()
  .refine((text) => text.trim() !== '', 'company.details.legalNameRequired')
  .pipe(plainName(companyPatchBodyLegalNameMax))

export const icoSchema = optional(companyPatchBodyIcoRegExp, 'company.details.icoInvalid')
export const dicSchema = optional(companyPatchBodyDicRegExp, 'company.details.dicInvalid')
export const addressLineSchema = z.string().transform((text) => text.trim())

export const seriesPatternSchema = z
  .string()
  .transform((text) => text.trim())
  .refine((text) => text !== '', 'errors.NUMBER_SERIES_INVALID')

export const seriesNumberSchema = z
  .string()
  .refine((text) => /^\d+$/.test(text), 'company.series.numberInvalid')
  .transform(Number)
  .refine((next) => next >= 1 && next <= companyPatchNumberSeriesBodyNextNumberMax, 'company.series.numberInvalid')

// The credentials dialog: one pair, verified together, so it is the one explicit confirm of the screen.
export const credentialsSchema = PaymentGatewayPutBody.pick({ merchantId: true, secret: true }).extend({
  merchantId: z
    .string()
    .trim()
    .regex(paymentGatewayPutBodyMerchantIdRegExp, 'company.gateway.credentials.merchantIdInvalid'),
  secret: z
    .string()
    .min(1, 'company.gateway.credentials.secretRequired')
    .max(paymentGatewayPutBodySecretMax, 'validation.tooLong'),
})
export type CredentialsValues = z.infer<typeof credentialsSchema>
