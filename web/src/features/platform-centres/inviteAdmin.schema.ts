import { z } from 'zod'

import {
  PlatformCentresInviteAdminBody,
  platformCentresInviteAdminBodyEmailMax,
} from 'src/api/zod/platform/platform.zod'
import { plainEmail } from 'src/utils/plainEmail'

// Derived from the generated invitation body.
export const inviteAdminSchema = PlatformCentresInviteAdminBody.extend({
  email: z
    .string()
    .trim()
    .min(1, 'validation.required')
    .max(platformCentresInviteAdminBodyEmailMax, 'validation.tooLong')
    .pipe(plainEmail),
})
export type InviteAdminValues = z.infer<typeof inviteAdminSchema>
