import { z } from 'zod'

// The api's rule (api IsPlainEmail): before the last @ only letters, digits, dot, underscore, hyphen and plus, so a
// stored address cannot break out of a mailto: link.
const PLAIN_LOCAL_PART = /^[A-Za-z0-9._+-]+$/
const anEmail = z.email()

// One message per value: not an e-mail at all, or an e-mail with characters the api refuses.
export const plainEmail = z.string().superRefine((email, context) => {
  if (!anEmail.safeParse(email).success) {
    context.addIssue({ code: 'custom', message: 'validation.email' })
    return
  }
  if (!PLAIN_LOCAL_PART.test(email.slice(0, email.lastIndexOf('@')))) {
    context.addIssue({ code: 'custom', message: 'validation.plainEmail' })
  }
})
