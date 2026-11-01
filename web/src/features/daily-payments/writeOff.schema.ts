import { DuePartsWriteOffBody } from 'src/api/zod/payments/payments.zod'

import type { z } from 'zod'

export const writeOffSchema = DuePartsWriteOffBody.pick({ reason: true })

export type WriteOffValues = z.infer<typeof writeOffSchema>
