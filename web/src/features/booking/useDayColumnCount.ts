import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'

import { columnsFrom } from './dayColumns.model'

const fits = (count: number, mapped: boolean) => `(min-width: ${px(columnsFrom(count, mapped))})`

// screen-booking-timeslots: as many day columns as fit, from one on a phone to five; `mapped` when the court map shows.
export const useDayColumnCount = (mapped: boolean) => {
  const two = useMediaQuery(fits(2, mapped), { noSsr: true })
  const three = useMediaQuery(fits(3, mapped), { noSsr: true })
  const four = useMediaQuery(fits(4, mapped), { noSsr: true })
  const five = useMediaQuery(fits(5, mapped), { noSsr: true })
  return five ? 5 : four ? 4 : three ? 3 : two ? 2 : 1
}
