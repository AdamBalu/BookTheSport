import { z } from 'zod'

import { RefundTarget, StaffRefundReason } from 'src/api/model'

const NOTE_MAX = 200

// What staff say about a refund (payments design §2.7): where it goes and why; a note only with "Jiný důvod".
export const refundChoiceSchema = z
  .object({
    target: z.enum(RefundTarget),
    reason: z.enum(StaffRefundReason).nullable(),
    note: z.string().max(NOTE_MAX, 'refundFields.noteTooLong'),
  })
  .superRefine(({ reason, note }, context) => {
    if (reason === null) context.addIssue({ code: 'custom', path: ['reason'], message: 'refundFields.reasonRequired' })
    if (reason === 'other' && note.trim() === '')
      context.addIssue({ code: 'custom', path: ['note'], message: 'refundFields.noteRequired' })
  })

export type RefundChoiceValues = z.infer<typeof refundChoiceSchema>
