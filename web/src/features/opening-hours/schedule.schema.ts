import { z } from 'zod'

import { hoursProblem, hoursSchema } from './hours.schema'

// The weekly card: whose version (resourceId, null = the centre), from which day, and the seven days Monday first.
// A court that follows the centre ("Vlastní otevírací doba" off) saves no hours, so its days are not checked.
export const scheduleSchema = z
  .object({
    resourceId: z.string().nullable(),
    validFrom: z.string(),
    ownHours: z.boolean(),
    days: z.array(hoursSchema),
  })
  .superRefine(({ ownHours, days }, context) => {
    if (!ownHours) return
    days.forEach((day, index) => {
      const problem = hoursProblem(day)
      if (problem) context.addIssue({ code: 'custom', path: ['days', index], message: problem })
    })
  })
export type ScheduleValues = z.infer<typeof scheduleSchema>
