import { z } from 'zod'

import {
  walkInCreateBodyEmailMax,
  walkInCreateBodyFirstNameMax,
  walkInCreateBodyLastNameMax,
  walkInCreateBodyPhoneMax,
} from 'src/api/zod/customers/customers.zod'
import { plainEmail } from 'src/utils/plainEmail'

const required = (max: number) => z.string().trim().min(1, 'validation.required').max(max, 'validation.tooLong')

// The walk-in body (POST /customers/walk-in); the e-mail is optional, '' = none.
export const newCustomerSchema = z.object({
  firstName: required(walkInCreateBodyFirstNameMax),
  lastName: required(walkInCreateBodyLastNameMax),
  phone: required(walkInCreateBodyPhoneMax),
  email: z
    .string()
    .trim()
    .max(walkInCreateBodyEmailMax, 'validation.tooLong')
    .pipe(z.union([z.literal(''), plainEmail])),
})
export type NewCustomerValues = z.infer<typeof newCustomerSchema>

const PHONE_QUERY = /^[\d\s+()./-]+$/
const EMAIL_QUERY = /^[^\s@]+@[^\s@]*$/

// Prefill from the search: a phone query fills the phone, an e-mail query the e-mail, a name query the first word and
// the rest.
export const prefillFrom = (query: string): NewCustomerValues => {
  const text = query.trim()
  if (PHONE_QUERY.test(text)) return { firstName: '', lastName: '', phone: text, email: '' }
  if (EMAIL_QUERY.test(text)) return { firstName: '', lastName: '', phone: '', email: text }
  const [firstName = '', ...rest] = text.split(/\s+/)
  return { firstName, lastName: rest.join(' '), phone: '', email: '' }
}
