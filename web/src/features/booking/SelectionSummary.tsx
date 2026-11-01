import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { formatBookingDay, formatWindow } from 'src/utils/bookingFormat'

import { BarEnd, BarTotal, Dock, Figure, Grow, Hint } from './SelectionSummary.styles'

import type { PickedSelection } from './pickedSelection'
import type { SummaryContent } from './useSummaryContent'

export type SummaryPlace = 'phone' | 'dock'

type SelectionSummaryProps = {
  picked: PickedSelection
  place: SummaryPlace
  content: SummaryContent
}

const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

// The running selection when every court shares one window (one block in either mode):
// the phone's sticky dock, or the desktop's low "Vaše rezervace" bar.
export const SelectionSummary = ({ picked, place, content }: SelectionSummaryProps) => {
  const { t, i18n } = useTranslation()
  const { total, hint, refusal, label, signInNote, proceed } = content
  const { activity, date, blocks } = picked
  const [{ start, minutes }] = blocks as [PickedSelection['blocks'][number]]
  const several = blocks.length > 1
  const names = blocks.map(({ name }) => name).join(', ')
  const window = formatWindow(start, start + minutes)
  const day = formatBookingDay(date, i18n.language)
  const length = t('booking.summary.minutes', { minutes })
  const count = several && t('booking.summary.courts', { count: blocks.length })
  // G34/G35 phone dock: a row with the button beside; a column with a full-width one under a note.
  const column = place === 'phone' && (content.onboarding || signInNote !== null || hint !== null || refusal !== null)
  const action = (
    <Button fullWidth={column || place === 'dock'} disabled={content.disabled} onClick={proceed}>
      {label}
    </Button>
  )

  const caption =
    place === 'dock' ? (
      joined(activity.name, count, length, signInNote)
    ) : (
      <>
        {joined(count || day, length, signInNote)}
        {total && <> · {total}</>}
      </>
    )
  return (
    <Dock column={column} sticky={place === 'phone'} aria-label={t('booking.summary.title')}>
      <Grow>
        {place === 'dock' && (
          <Typography variant="caption" component="p">
            {t('booking.summary.title')}
          </Typography>
        )}
        <Typography variant="subtitle1">
          {place === 'dock' ? joined(day, window, names) : joined(window, names)}
        </Typography>
        {hint && !refusal ? <Hint>{hint}</Hint> : <Typography variant="caption">{caption}</Typography>}
        {refusal && <Hint role="alert">{refusal}</Hint>}
      </Grow>
      {place === 'dock' ? (
        <BarEnd>
          <BarTotal>
            {total && (
              <Typography variant="h2" component="span">
                <Figure>{total}</Figure>
              </Typography>
            )}
          </BarTotal>
          {action}
        </BarEnd>
      ) : (
        action
      )}
    </Dock>
  )
}
