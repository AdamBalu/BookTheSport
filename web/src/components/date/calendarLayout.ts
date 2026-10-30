import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

export const DAYS_PER_WEEK = 7

// The mockup draws the calendar 340 px wide; seven 44 px day targets plus gaps and padding need this much.
export const calendarWidth =
  DAYS_PER_WEEK * tokens.space.minTarget + (DAYS_PER_WEEK - 1) * space.dayGap + 2 * space.calendarPadding

export const MONTHS_PER_ROW = 3
