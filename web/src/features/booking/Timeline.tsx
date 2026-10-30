import { type CSSProperties, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { CheckIcon, PlusIcon } from 'src/components/icons/icons'
import { useSettled } from 'src/components/motion/useSettled'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { formatWindow } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { Grid, labelColumn, Scroll } from './Timeline.styles'
import { useCourtAttributes } from './useCourtAttributes'
import { cellKey, useTimelineFocus } from './useTimelineFocus'

import type { Block } from './timeline.model'
import type { BookingDayDto, DayRunDto } from 'src/api/model'

const { calendar, space } = mockupTokens
const MINUTES_PER_HOUR = 60

type TimelineProps = {
  day: BookingDayDto & { span: NonNullable<BookingDayDto['span']> }
  from: number
  blocks: readonly Block[]
  attributes: boolean
  vertical: boolean
  wide: boolean
  onTap: (resourceId: string, minute: number) => void
}

const kindOf = (run: DayRunDto) => (run.kind === 'free' ? 'free' : run.kind === 'past' ? 'past' : 'busy')

// The width the calendar has: decides whether the vertical grid's courts fit at 44 px or need their own scroll box.
const useWidth = () => {
  const [width, setWidth] = useState(0)
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [])
  return { width, ref }
}

// screen-booking-calendar (55af0ab): one grid carries the hour labels, the bands and every half-hour's cell, so each
// label sits exactly on its line. Desktop: courts are rows and time runs across; phones and tablets (`vertical`): time
// runs down and courts are columns. A cell shows its time on hover, touch or focus; a chosen block is only filled.
export const Timeline = ({ day, from, blocks, attributes, vertical, wide, onTap }: TimelineProps) => {
  const { t } = useTranslation()
  const settled = useSettled()
  const attributesOf = useCourtAttributes()
  const { width, ref } = useWidth()
  const [more, setMore] = useState(true)
  const { slotMinutes, span, resources } = day
  const steps = (span.endMinute - from) / slotMinutes
  const courts = resources.length
  const indexOf = (minute: number) => (minute - from) / slotMinutes
  const first = blocks[0]
  const focus = useTimelineFocus(
    resources,
    first ? { resourceId: first.resourceId, minute: first.start } : null,
    vertical,
  )
  const boxed = vertical && width > 0 && calendar.timeColumn + courts * calendar.courtMin > width
  const rowHeight = px(wide ? calendar.rowHeightWide : calendar.rowHeight)

  // Grid areas: `court` is the court's place, `at` the first step, `length` how many steps it covers.
  const area = (court: number, at: number, length = 1): CSSProperties =>
    vertical
      ? { gridColumn: court + 2, gridRow: `${String(at + 3)} / span ${String(length)}` }
      : { gridRow: court + 2, gridColumn: `${String(at + 2)} / span ${String(length)}` }
  const step = (court: number) => `s${String(Math.min(court, space.staggerCap))}`
  const chosen = (resourceId: string, minute: number) =>
    blocks.some(
      (block) => block.resourceId === resourceId && minute >= block.start && minute < block.start + block.minutes,
    )

  const hours = Array.from({ length: steps + 1 }, (_, index) => from + index * slotMinutes).filter(
    (minute, index) => index === steps || minute % MINUTES_PER_HOUR === 0,
  )
  const now =
    day.nowMinute !== null && day.nowMinute >= from && day.nowMinute < span.endMinute ? indexOf(day.nowMinute) : null

  const template: CSSProperties = vertical
    ? {
        gridTemplateColumns: `${px(calendar.timeColumn)} repeat(${String(courts)}, minmax(${px(calendar.courtMin)}, ${px(calendar.courtMax)}))`,
        gridTemplateRows: `auto ${px(calendar.spacerRow)} repeat(${String(steps)}, ${rowHeight})`,
      }
    : {
        gridTemplateColumns: `${px(labelColumn(wide, attributes))} repeat(${String(steps)}, minmax(0, ${px(calendar.cellMax)}))`,
        gridTemplateRows: `${px(calendar.headerRow)} repeat(${String(courts)}, ${rowHeight})`,
      }

  return (
    <Scroll
      ref={ref}
      boxed={boxed}
      more={boxed && more}
      onScroll={(event) => {
        const box = event.currentTarget
        setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1)
      }}
    >
      <Grid
        role="group"
        aria-label={t('booking.timeline.grid')}
        data-orientation={vertical ? 'vertical' : 'horizontal'}
        vertical={vertical}
        wide={wide}
        settled={settled}
        style={template}
        onKeyDown={focus.onKeyDown}
      >
        {vertical && (
          <>
            <span className="corner" />
            <span className="tcol" style={{ gridRow: `2 / span ${String(steps + 1)}` }} />
          </>
        )}
        {hours.map((minute) => {
          const end = minute === span.endMinute
          const at = indexOf(minute)
          return (
            <span
              key={minute}
              className={end ? 'hh end' : 'hh'}
              data-minute={minute}
              style={vertical ? { gridRow: end ? at + 2 : at + 3 } : { gridColumn: end ? at + 1 : at + 2 }}
            >
              {formatMinute(minute)}
            </span>
          )
        })}
        {resources.flatMap((resource, court) => [
          <span
            key={`${resource.id}-label`}
            className={`lab ${step(court)}`}
            style={vertical ? { gridColumn: court + 2 } : { gridRow: court + 2 }}
          >
            <span>{resource.name}</span>
            {attributes && <OptionAttributes items={attributesOf(resource)} />}
          </span>,
          ...resource.runs.flatMap((run) => {
            const start = Math.max(run.startMinute, from)
            if (start >= run.endMinute) return []
            const length = (run.endMinute - start) / slotMinutes
            const band = (
              <span
                key={`${resource.id}-${String(start)}`}
                className={`run ${kindOf(run)} ${step(court)}`}
                style={area(court, indexOf(start), length)}
              />
            )
            if (run.kind !== 'free') return [band]
            const cells = Array.from({ length }, (_, index) => {
              const minute = start + index * slotMinutes
              const spot = { resourceId: resource.id, minute }
              const edge = vertical ? court >= courts - 2 : indexOf(minute) >= steps - 2
              const classes = [
                'z',
                index === 0 && 'first',
                index === length - 1 && 'last',
                minute % MINUTES_PER_HOUR === 0 && 'hr',
                edge && 'er',
              ].filter(Boolean)
              return (
                <button
                  key={cellKey(spot)}
                  type="button"
                  className={classes.join(' ')}
                  style={area(court, indexOf(minute))}
                  data-cell={cellKey(spot)}
                  data-minute={minute}
                  tabIndex={focus.isTabStop(spot) ? 0 : -1}
                  aria-pressed={chosen(resource.id, minute)}
                  aria-label={t('booking.timeline.cell', { time: formatMinute(minute), resource: resource.name })}
                  onFocus={() => {
                    focus.onFocusCell(spot)
                  }}
                  onClick={() => {
                    onTap(resource.id, minute)
                  }}
                >
                  <PlusIcon />
                  <span className="tag" aria-hidden>
                    {formatWindow(minute, minute + slotMinutes)}
                  </span>
                </button>
              )
            })
            return [band, ...cells]
          }),
        ])}
        {blocks.map((block) => {
          const court = resources.findIndex((resource) => resource.id === block.resourceId)
          return court < 0 ? null : (
            <span
              key={`${block.resourceId}-mark`}
              className="mark"
              aria-hidden
              style={area(court, indexOf(block.start), block.minutes / slotMinutes)}
            >
              <CheckIcon />
            </span>
          )
        })}
        {now !== null && (
          <span
            className="now"
            aria-hidden
            style={
              vertical
                ? {
                    gridRow: Math.floor(now) + 3,
                    gridColumn: `2 / span ${String(courts)}`,
                    top: `calc(${(now - Math.floor(now)).toFixed(3)} * ${rowHeight})`,
                  }
                : {
                    gridColumn: Math.floor(now) + 2,
                    marginLeft: `calc(${(now - Math.floor(now)).toFixed(3)} * 100% - ${px(space.hairline)})`,
                  }
            }
          />
        )}
      </Grid>
    </Scroll>
  )
}
