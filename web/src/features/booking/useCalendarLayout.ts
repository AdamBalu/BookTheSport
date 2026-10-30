import { useMediaQuery } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

const { calendar } = mockupTokens

const HORIZONTAL = `(min-width: ${String(calendar.horizontalFrom)}px) and (pointer: fine)`
const WIDE = `(min-width: ${String(calendar.wideFrom)}px) and (pointer: fine)`

// screen-booking-calendar (55af0ab): below 1280 px or on a touch screen time runs down (phones, tablets); from 1280 px
// with a fine pointer courts are rows; from 1800 px the rows grow and the summary moves into a card beside.
export const useCalendarLayout = () => {
  const horizontal = useMediaQuery(HORIZONTAL, { noSsr: true })
  const wide = useMediaQuery(WIDE, { noSsr: true })
  return { vertical: !horizontal, wide: horizontal && wide }
}
