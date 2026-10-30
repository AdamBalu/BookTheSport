import { useTranslation } from 'react-i18next'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { Legend } from './Timeline.styles'

type TimelineLegendProps = { placement: 'header' | 'footer' | 'hint' }

// The timeline's legend sits in its header on the desktop and under the grid on the phone; the desktop adds the hint
// on how to pick (screen-booking-calendar).
export const TimelineLegend = ({ placement }: TimelineLegendProps) => {
  const { t } = useTranslation()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  if (placement === 'hint')
    return desktop ? (
      <Typography variant="caption" component="p">
        {t('booking.timeline.hint')}
      </Typography>
    ) : null
  if (desktop !== (placement === 'header')) return null
  return (
    <Legend aria-hidden>
      {(['free', 'busy', 'selected', 'now'] as const).map((kind) => (
        <span key={kind}>
          <i className={kind} />
          {t(`booking.legend.${kind === 'busy' ? 'booked' : kind}`)}
        </span>
      ))}
    </Legend>
  )
}
