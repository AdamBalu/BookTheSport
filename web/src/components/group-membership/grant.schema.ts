import { z } from 'zod'

// GrantDialog (G-C6) and VerifyDocumentDialog: the group, and the document's expiry where the group's rule needs it
// ('' = none).
export const grantSchema = z.object({
  groupId: z.string().min(1, 'validation.required'),
  validUntil: z.string(),
})
export type GrantValues = z.infer<typeof grantSchema>
