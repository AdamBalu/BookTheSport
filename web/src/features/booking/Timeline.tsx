import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { CheckIcon, PlusIcon } from 'src/components/icons/icons'
import { useSettled } from 'src/components/motion/useSettled'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { formatMinute } from 'src/utils/localTime'

import { Cell, CourtLabel, Grid, Hour, NowLine, Run, Scroll } from './Timeline.styles'
import { useCourtAttributes } from './useCourtAttributes'
import { cellKey, useTimelineFocus } from './useTimelineFocus'

import type { Selection } from './booking.params'
import type { BookingDayDto, DayResourceDto, DayRunDto } from 'src/api/model'

const { booking } = mockupTokens
const MINUTES_PER_HOUR = 60
const FIRST_COURT_ROW = 2
const FIRST_SLOT_COLUMN = 2

type TimelineProps = {
  day: BookingDayDto & { span: NonNullable<BookingDayDto['span']> }
  selection: Selection | null
  attributes: boolean
  onTap: (resourceId: string, minute: number) => void
}

const kindOf = (run: DayRunDto) => (run.kind === 'free' ? 'free' : run.kind === 'past' ? 'past' : 'busy')

// screen-booking-calendar: courts as rows across the day's span; free stretches are bands of slot buttons, booked and
// closed time one quiet band, past time hatched, a line at now. Rows enter one after another on load only.
export const Timeline = ({ day, selection, attributes, onTap }: TimelineProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const settled = useSettled()
  const attributesOf = useCourtAttributes()
  const { slotMinutes, span } = day
  const focus = useTimelineFocus(day.resources, selection)
  const slots = useMemo(
    () =>
      new Map(
        day.resources.map((resource) => [
          resource.id,
          new Map(resource.freeSlots.map((slot) => [slot.startMinute, slot])),
        ]),
      ),
    [day.resources],
  )
  // The phone opens each day at the current time (mockup data-tline-scroll): one slot of context before the now line,
  // after the court labels; a new day or label width scrolls again.
  const labelWidth = attributes ? booking.labelColumnAttributes : booking.labelColumn
  const scrollToNow = useCallback(
    (node: HTMLDivElement | null) => {
      const now = node?.querySelector<HTMLElement>('[data-now]')
      if (node) node.scrollLeft = now ? Math.max(0, now.offsetLeft - labelWidth - booking.cellWidth) : 0
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run per day, the ref reads the DOM
    [day.date, labelWidth],
  )
  const columns = (span.endMinute - span.startMinute) / slotMinutes
  const columnOf = (minute: number) => (minute - span.startMinute) / slotMinutes + FIRST_SLOT_COLUMN
  const hours = Array.from({ length: columns }, (_, index) => span.startMinute + index * slotMinutes).filter(
    (minute) => minute % MINUTES_PER_HOUR === 0,
  )
  const hourSpan = Math.max(1, MINUTES_PER_HOUR / slotMinutes)
  const step = (row: number) => (settled ? null : row)
  const isSelected = (resourceId: string, minute: number) =>
    selection !== null &&
    selection.resourceIds.includes(resourceId) &&
    minute >= selection.start &&
    minute < selection.start + selection.minutes

  const cells = (resource: DayResourceDto, run: DayRunDto) =>
    Array.from({ length: (run.endMinute - run.startMinute) / slotMinutes }, (_, index) => {
      const minute = run.startMinute + index * slotMinutes
      const slot = slots.get(resource.id)?.get(minute)
      const spot = { resourceId: resource.id, minute }
      const time = formatMinute(minute)
      const selected = isSelected(resource.id, minute)
      return (
        <Cell
          key={minute}
          type="button"
          data-cell={cellKey(spot)}
          tabIndex={focus.isTabStop(spot) ? 0 : -1}
          onFocus={() => {
            focus.onFocusCell(spot)
          }}
          aria-pressed={selected}
          aria-label={t('booking.timeline.cell', { time, resource: resource.name })}
          title={
            slot?.priceMinor === null || slot === undefined
              ? t('booking.timeline.cellTitleUnpriced', { time, resource: resource.name })
              : t('booking.timeline.cellTitle', {
                  time,
                  resource: resource.name,
                  price: money(slot.priceMinor),
                  slot: slotMinutes,
                })
          }
          onClick={() => {
            onTap(resource.id, minute)
          }}
        >
          {selected ? <CheckIcon /> : <PlusIcon />}
        </Cell>
      )
    })

  const now =
    day.nowMinute !== null && day.nowMinute >= span.startMinute && day.nowMinute < span.endMinute
      ? (day.nowMinute - span.startMinute) / slotMinutes
      : null

  return (
    <Scroll ref={scrollToNow}>
      <Grid
        role="group"
        aria-label={t('booking.timeline.grid')}
        columns={columns}
        attributes={attributes}
        onKeyDown={focus.onKeyDown}
      >
        {hours.map((minute) => (
          <Hour key={minute} style={{ gridColumn: `${String(columnOf(minute))} / span ${String(hourSpan)}` }}>
            {formatMinute(minute)}
          </Hour>
        ))}
        {day.resources.flatMap((resource, index) => {
          const row = index + FIRST_COURT_ROW
          return [
            <CourtLabel key={`${resource.id}-label`} step={step(index)} style={{ gridRow: row }}>
              {resource.name}
              {attributes && <OptionAttributes items={attributesOf(resource)} />}
            </CourtLabel>,
            ...resource.runs.map((run) => (
              <Run
                key={`${resource.id}-${String(run.startMinute)}`}
                kind={kindOf(run)}
                step={step(index)}
                style={{
                  gridRow: row,
                  gridColumn: `${String(columnOf(run.startMinute))} / span ${String((run.endMinute - run.startMinute) / slotMinutes)}`,
                }}
              >
                {run.kind === 'free' && cells(resource, run)}
              </Run>
            )),
          ]
        })}
        {now !== null && (
          <NowLine
            data-now
            aria-hidden
            style={{
              gridColumn: Math.floor(now) + FIRST_SLOT_COLUMN,
              marginLeft: `calc(${(now - Math.floor(now)).toFixed(3)} * 100%)`,
            }}
          />
        )}
      </Grid>
    </Scroll>
  )
}
