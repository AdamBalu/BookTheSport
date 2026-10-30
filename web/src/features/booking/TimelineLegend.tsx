import { useTranslation } from 'react-i18next'

import { Legend } from './Timeline.styles'

// What the calendar's colours mean: in the card's heading on the desktop, under the grid on phones and tablets.
export const TimelineLegend = () => {
  const { t } = useTranslation()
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
