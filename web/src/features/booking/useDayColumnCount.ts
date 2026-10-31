import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'

import { columnsFrom } from './dayColumns.model'

const fits = (count: number) => `(min-width: ${px(columnsFrom(count))})`

// screen-booking-timeslots: as many day columns as fit, from one on a phone to five.
export const useDayColumnCount = () => {
  const two = useMediaQuery(fits(2), { noSsr: true })
  const three = useMediaQuery(fits(3), { noSsr: true })
  const four = useMediaQuery(fits(4), { noSsr: true })
  const five = useMediaQuery(fits(5), { noSsr: true })
  return five ? 5 : four ? 4 : three ? 3 : two ? 2 : 1
}
