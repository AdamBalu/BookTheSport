import { z } from 'zod'

import {
  MeCreateProfileBody,
  meCreateProfileBodyFirstNameMax,
  meCreateProfileBodyLastNameMax,
  meCreateProfileBodyPhoneMax,
} from 'src/api/zod/me/me.zod'

// Derived from the generated request schema; the form keeps the phone as text ('' = none) and the terms as a checkbox.
const nameField = (max: number) => z.string().trim().min(1, 'validation.required').max(max, 'validation.tooLong')
const phoneField = z.string().trim().max(meCreateProfileBodyPhoneMax, 'validation.tooLong')

export const profileCompleteSchema = MeCreateProfileBody.pick({ marketingConsent: true }).extend({
  firstName: nameField(meCreateProfileBodyFirstNameMax),
  lastName: nameField(meCreateProfileBodyLastNameMax),
  phone: phoneField,
  acceptTerms: z.boolean().refine((accepted) => accepted, 'account.complete.termsRequired'),
})
export type ProfileCompleteValues = z.infer<typeof profileCompleteSchema>

export const profileEditSchema = profileCompleteSchema.pick({ firstName: true, lastName: true, phone: true })
export type ProfileEditValues = z.infer<typeof profileEditSchema>

export const phoneOrNull = (phone: string) => (phone === '' ? null : phone)
