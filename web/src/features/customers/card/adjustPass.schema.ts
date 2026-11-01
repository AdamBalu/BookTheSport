import { z } from 'zod'

import { PassAdjustReason } from 'src/api/model'

// "Upravit vstupy": one service, a change either way, a reason code.
export const adjustPassSchema = z.object({
  allowanceId: z.string(),
  reason: z
    .enum(PassAdjustReason)
    .nullable()
    .refine((reason) => reason !== null, 'holdings.adjust.reasonRequired'),
})

export type AdjustPassValues = { allowanceId: string; reason: PassAdjustReason | null }
