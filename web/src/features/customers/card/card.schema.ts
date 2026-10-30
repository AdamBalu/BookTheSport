import { z } from 'zod'

import {
  customerContactUpdateBodyEmailMax,
  customerContactUpdateBodyFirstNameMax,
  customerContactUpdateBodyLastNameMax,
  customerContactUpdateBodyPhoneMax,
  customerNotesCreateBodyTextMax,
  customerStandingBlockBodyReasonMax,
} from 'src/api/zod/customer-desk/customer-desk.zod'
import { formatPhone } from 'src/utils/phone'
import { plainEmail } from 'src/utils/plainEmail'
import { plainName, plainText } from 'src/utils/plainText'

import type { CustomerCardDto, UpdateCustomerContactDto } from 'src/api/model'

const filled = (max: number) => plainText(max).refine((text) => text.trim() !== '', 'validation.required')

// BlockDialog (G-C8): the staff-internal reason, 1–200 characters.
export const blockSchema = z.object({ reason: filled(customerStandingBlockBodyReasonMax) })
export type BlockValues = z.infer<typeof blockSchema>

// The notes composer (G-C11): plain text, 1–500 characters, line breaks kept.
export const noteSchema = z.object({ text: filled(customerNotesCreateBodyTextMax) })
export type NoteValues = z.infer<typeof noteSchema>

// EditContactDialog (G-C10): a desk profile edits every field, an account profile only the phone; '' = no e-mail.
export const contactSchema = z.object({
  firstName: plainName(customerContactUpdateBodyFirstNameMax),
  lastName: plainName(customerContactUpdateBodyLastNameMax),
  phone: z.string().trim().min(1, 'validation.required').max(customerContactUpdateBodyPhoneMax, 'validation.tooLong'),
  email: z
    .string()
    .trim()
    .max(customerContactUpdateBodyEmailMax, 'validation.tooLong')
    .pipe(z.union([z.literal(''), plainEmail])),
})
export type ContactValues = z.infer<typeof contactSchema>

export const toContactValues = (card: CustomerCardDto): ContactValues => ({
  firstName: card.firstName,
  lastName: card.lastName,
  phone: card.phoneE164 ? formatPhone(card.phoneE164) : '',
  email: card.email ?? '',
})

// PATCH /customers/:id sends only what changed; an account profile owns its name and e-mail (§2.7).
export const contactBody = (values: ContactValues, card: CustomerCardDto): UpdateCustomerContactDto => {
  const before = toContactValues(card)
  const body: UpdateCustomerContactDto = {}
  if (values.phone !== before.phone) body.phone = values.phone
  if (card.hasAccount) return body
  if (values.firstName !== before.firstName) body.firstName = values.firstName
  if (values.lastName !== before.lastName) body.lastName = values.lastName
  if (values.email !== before.email) body.email = values.email === '' ? null : values.email
  return body
}

// GrantDialog (G-C6) and VerifyDialog: the group, and the document's expiry where the group's rule needs it ('' = none).
export const grantSchema = z.object({
  groupId: z.string().min(1, 'validation.required'),
  validUntil: z.string(),
})
export type GrantValues = z.infer<typeof grantSchema>
