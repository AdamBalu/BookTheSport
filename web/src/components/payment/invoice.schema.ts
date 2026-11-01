import { z } from 'zod'

import type { InvoiceRequestDto } from 'src/api/model'

const FIELD_MAX = 200

// Digits and shape only, no register lookup (payments design §2.13); the api checks the same.
export const invoiceSchema = z.object({
  companyName: z.string().trim().min(1, 'invoiceDialog.required').max(FIELD_MAX, 'invoiceDialog.tooLong'),
  ico: z.string().regex(/^\d{8}$/u, 'invoiceDialog.icoShape'),
  dic: z.string().regex(/^([A-Z]{2}\d{8,12})?$/u, 'invoiceDialog.dicShape'),
  street: z.string().trim().min(1, 'invoiceDialog.required').max(FIELD_MAX, 'invoiceDialog.tooLong'),
  city: z.string().trim().min(1, 'invoiceDialog.required').max(FIELD_MAX, 'invoiceDialog.tooLong'),
})

export type InvoiceValues = z.infer<typeof invoiceSchema>

export const invoiceValuesToBody = ({ companyName, ico, dic, street, city }: InvoiceValues): InvoiceRequestDto => ({
  companyName,
  ico,
  ...(dic !== '' && { dic }),
  addressLines: [street, city],
})
