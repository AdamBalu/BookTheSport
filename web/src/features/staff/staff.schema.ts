import { z } from 'zod'

import {
  StaffCreateBody,
  staffCreateBodyEmailMax,
  staffCreateBodyFirstNameMax,
  staffCreateBodyLastNameMax,
} from 'src/api/zod/staff/staff.zod'
import { plainEmail } from 'src/utils/plainEmail'

// The dialog asks for one "first and last name" field (mockup); the last word is the last name.
export const splitName = (fullName: string) => {
  const words = fullName.trim().split(/\s+/)
  const lastName = words.pop() ?? ''
  return { firstName: words.join(' '), lastName }
}

// Derived from the generated invite body; the name is one field here and split on submit.
export const staffDialogSchema = StaffCreateBody.pick({ role: true, canRefund: true, canExport: true }).extend({
  name: z
    .string()
    .trim()
    .min(1, 'validation.required')
    .refine((name) => splitName(name).firstName !== '', 'staff.dialog.nameIncomplete')
    .refine((name) => {
      const { firstName, lastName } = splitName(name)
      return firstName.length <= staffCreateBodyFirstNameMax && lastName.length <= staffCreateBodyLastNameMax
    }, 'validation.tooLong'),
  email: z
    .string()
    .trim()
    .min(1, 'validation.required')
    .max(staffCreateBodyEmailMax, 'validation.tooLong')
    .pipe(plainEmail),
})
export type StaffDialogValues = z.infer<typeof staffDialogSchema>

// Editing keeps the name and e-mail read-only; only the access fields are validated.
export const staffEditSchema = staffDialogSchema.extend({ name: z.string(), email: z.string() })
