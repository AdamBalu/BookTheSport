import {
  SupportRequestsCreateBody,
  supportRequestsCreateBodyReasonMax,
  supportRequestsCreateBodyReasonMin,
} from 'src/api/zod/platform/platform.zod'
import { plainText } from 'src/utils/plainText'

import type { z } from 'zod'

// Derived from the generated request body: the reason the centre admin reads, 10–300 characters once trimmed.
export const supportRequestSchema = SupportRequestsCreateBody.extend({
  reason: plainText(supportRequestsCreateBodyReasonMax).refine(
    (reason) => reason.trim().length >= supportRequestsCreateBodyReasonMin,
    'platform.supportRequest.reasonTooShort',
  ),
})
export type SupportRequestValues = z.infer<typeof supportRequestSchema>
