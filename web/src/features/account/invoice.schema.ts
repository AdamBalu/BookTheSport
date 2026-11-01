import { z } from 'zod'

import {
  myPaymentsIssueInvoiceBodyCompanyNameMax,
  myPaymentsIssueInvoiceBodyDicRegExp,
  myPaymentsIssueInvoiceBodyIcoRegExp,
} from 'src/api/zod/payments/payments.zod'

const required = z.string().trim().min(1, 'validation.required')

// The generated request's shapes, with the messages G-P6 draws: digits and shape only, no register lookup.
export const invoiceSchema = z.object({
  companyName: required.max(myPaymentsIssueInvoiceBodyCompanyNameMax, 'validation.tooLong'),
  ico: z.string().trim().regex(myPaymentsIssueInvoiceBodyIcoRegExp, 'account.invoice.icoInvalid'),
  dic: z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => value === '' || myPaymentsIssueInvoiceBodyDicRegExp.test(value), 'account.invoice.dicInvalid'),
  street: required,
  city: required,
})
export type InvoiceValues = z.infer<typeof invoiceSchema>

export const INVOICE_DEFAULTS: InvoiceValues = { companyName: '', ico: '', dic: '', street: '', city: '' }

export const invoiceBody = ({ companyName, ico, dic, street, city }: InvoiceValues) => ({
  companyName,
  ico,
  ...(dic === '' ? {} : { dic }),
  addressLines: [street, city],
})
