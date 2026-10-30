import { screen } from '@testing-library/react'

import type { userEvent } from '@testing-library/user-event'

// Picks a day of the year in a day-and-month field ("Day and month: …"): opens its calendar, switches to the months
// from the header, picks the month ("June"), then the day ("30 June").
export const pickDayMonth = async (
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  month: string,
  day: string,
) => {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${label}: `) }))
  await user.click(await screen.findByRole('button', { name: /, choose a month$/ }))
  await user.click(screen.getByRole('radio', { name: month }))
  await user.click(screen.getByRole('gridcell', { name: day }))
}
