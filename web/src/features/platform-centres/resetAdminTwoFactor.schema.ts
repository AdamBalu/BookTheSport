import { z } from 'zod'

import {
  PlatformCentresResetAdminTwoFactorBody,
  platformCentresResetAdminTwoFactorBodyEmailMax,
} from 'src/api/zod/platform/platform.zod'
import { plainEmail } from 'src/utils/plainEmail'

// Derived from the generated reset body.
export const resetAdminTwoFactorSchema = PlatformCentresResetAdminTwoFactorBody.extend({
  email: z
    .string()
    .trim()
    .min(1, 'validation.required')
    .max(platformCentresResetAdminTwoFactorBodyEmailMax, 'validation.tooLong')
    .pipe(plainEmail),
})
export type ResetAdminTwoFactorValues = z.infer<typeof resetAdminTwoFactorSchema>
