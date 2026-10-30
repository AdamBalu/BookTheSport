import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { formatBookingDay, formatWindow } from 'src/utils/bookingFormat'

import { Divider, Dock, Figure, Grow, Hint, PriceRow, SideCard } from './SelectionSummary.styles'
import { useSummaryContent } from './useSummaryContent'

import type { lengthIssue, PickedSelection } from './pickedSelection'
import type { ReactNode } from 'react'

export type SummaryPlace = 'phone' | 'dock' | 'side'

type SelectionSummaryProps = {
  picked: PickedSelection
  place: SummaryPlace
  issue: ReturnType<typeof lengthIssue>
  blocked: boolean
  courtChange?: ReactNode
  onCleared: () => void
}

const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

// The running selection when every court shares one window (one calendar block, or a time-slots chip on N courts):
// the phone's sticky dock, the calendar's summary row, or the "Vaše rezervace" card beside the picker.
export const SelectionSummary = ({ picked, place, issue, blocked, courtChange, onCleared }: SelectionSummaryProps) => {
  const { t, i18n } = useTranslation()
  const content = useSummaryContent(picked, issue, blocked, onCleared)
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
    <Button fullWidth={place === 'side' || column} disabled={content.disabled} onClick={proceed}>
      {label}
    </Button>
  )
  const note = (hint ?? refusal) && <Hint role={refusal ? 'alert' : undefined}>{refusal ?? hint}</Hint>

  if (place === 'side')
    return (
      <SideCard component="section" aria-label={t('booking.summary.title')}>
        <Typography variant="caption">{t('booking.summary.title')}</Typography>
        <Typography variant="h2" component="p">
          {joined(day, window)}
        </Typography>
        <Typography variant="caption">
          {joined(activity.name, names)}
          {courtChange && <> · {courtChange}</>}
        </Typography>
        <Typography variant="caption">{joined(count, length)}</Typography>
        <Divider />
        <PriceRow>
          <Typography variant="subtitle1" component="span">
            {t('booking.summary.price')}
          </Typography>
          <Typography variant="figure" component="span">
            <Figure>{total}</Figure>
          </Typography>
        </PriceRow>
        {note}
        {action}
      </SideCard>
    )

  const caption =
    place === 'dock' ? (
      joined(activity.name, count, length, signInNote)
    ) : (
      <>
        {joined(count || day, length, signInNote)}
        {total && <> · {total}</>}
        {courtChange && <> · {courtChange}</>}
      </>
    )
  return (
    <Dock column={column} sticky={place === 'phone'} aria-label={t('booking.summary.title')}>
      <Grow>
        <Typography variant="subtitle1">
          {place === 'dock' ? joined(day, window, names) : joined(window, names)}
        </Typography>
        {hint && !refusal ? <Hint>{hint}</Hint> : <Typography variant="caption">{caption}</Typography>}
        {refusal && <Hint role="alert">{refusal}</Hint>}
      </Grow>
      {place === 'dock' && total && (
        <Typography variant="h2" component="span">
          <Figure>{total}</Figure>
        </Typography>
      )}
      {action}
    </Dock>
  )
}
