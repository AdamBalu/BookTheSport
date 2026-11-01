import { type KeyboardEvent, memo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { CheckIcon, ChevronDownIcon } from 'src/components/icons/icons'
import { formatMinute } from 'src/utils/localTime'

import { CountButton, CourtChip, DayChips, DayFull, DayRow, DayTime, RowContent, RowSlot } from './DayColumn.styles'
import { useRowReveal } from './useRowReveal'

import type { TimeWithCourts } from './courtTimes.model'
import type { Block } from './timeline.model'

type TimeRowProps = {
  row: TimeWithCourts
  dayLabel: string
  chosen: readonly Block[]
  picks: readonly string[] | null
  limited: boolean
  open: boolean
  folded: boolean
  onOpen: (start: number | null) => void
  onFold: (start: number) => void
  onTap: (resourceId: string, start: number) => void
}

// One time of a day column (screen-booking-timeslots T16–T18): the count of its free courts, which toggles the courts
// themselves under it. One free court needs no count, and a row holding a chosen court stays open until its count folds it,
// the choice kept. With courts picked on the map (T22) the row shows those of them that are free, and whatever is chosen
// here, without a count.
// A wide screen lists about 150 of these, so a row re-renders only when its own props change.
export const TimeRow = memo((props: TimeRowProps) => {
  const { row, dayLabel, chosen, picks, limited, open, folded, onOpen, onFold, onTap } = props
  const { t } = useTranslation()
  const { start, end, courts } = row
  const time = formatMinute(start)
  const when = { time, end: formatMinute(end), day: dayLabel }
  const inOrder = (courtId: string) => chosen.some((block) => block.resourceId === courtId)
  const pressed = courts.filter(({ id }) => chosen.some((block) => block.resourceId === id && block.start === start))
  const expanded = open || (pressed.length > 0 && !folded)
  const revealed = picks !== null || (courts.length > 1 && expanded)
  const listed = picks ? courts.filter((court) => picks.includes(court.id) || pressed.includes(court)) : courts
  const slot = useRef<HTMLDivElement>(null)
  const focusNext = useRowReveal(slot, revealed, pressed.map(({ id }) => id).join(' '), picks?.join(' ') ?? '')

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open || pressed.length > 0) return
    focusNext()
    onOpen(null)
  }

  return (
    <DayRow role="group" aria-label={time} data-resource-ids={courts.map(({ id }) => id).join(' ')}>
      <DayTime aria-hidden>{time}</DayTime>
      <RowSlot ref={slot}>
        <RowContent onKeyDown={closeOnEscape}>
          {picks === null && courts.length > 1 && (
            <CountButton
              type="button"
              data-row-item
              aria-expanded={expanded}
              aria-label={t('booking.slots.courtsAt', {
                ...when,
                courts: t('booking.slots.freeCourts', { count: courts.length }),
              })}
              disabled={!expanded && limited && !courts.some(({ id }) => inOrder(id))}
              onClick={() => {
                if (expanded) {
                  onFold(start)
                  return
                }
                focusNext()
                onOpen(start)
              }}
            >
              {t('booking.slots.freeCourts', { count: courts.length })}
              <ChevronDownIcon />
            </CountButton>
          )}
          {listed.length === 0 && (
            <DayFull data-row-item>{t('booking.slots.pickedTaken', { count: picks?.length ?? 0 })}</DayFull>
          )}
          {listed.length > 0 && (revealed || courts.length === 1) && (
            <DayChips>
              {listed.map((court) => {
                const on = pressed.includes(court)
                return (
                  <CourtChip
                    key={court.id}
                    type="button"
                    data-row-item
                    data-resource-id={court.id}
                    aria-pressed={on}
                    aria-label={t('booking.slots.courtTime', { ...when, court: court.name })}
                    disabled={limited && !inOrder(court.id)}
                    onClick={() => {
                      onTap(court.id, start)
                    }}
                  >
                    {on && <CheckIcon />}
                    {court.name}
                  </CourtChip>
                )
              })}
            </DayChips>
          )}
        </RowContent>
      </RowSlot>
    </DayRow>
  )
})

TimeRow.displayName = 'TimeRow'
