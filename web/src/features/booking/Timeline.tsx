import { type CSSProperties, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { CheckIcon, PlusIcon } from 'src/components/icons/icons'
import { usePageSettled } from 'src/components/motion/useSettled'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { useCourtAttributes } from 'src/components/select/useCourtAttributes'
import { useElementSize } from 'src/components/useElementSize'
import { formatMinute } from 'src/utils/localTime'

import { Grid, labelColumn, Scroll, StuckNames } from './Timeline.styles'
import { useTimelineDrag } from './useTimelineDrag'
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
  onDrag: (resourceId: string, anchor: number, target: number) => void
  dragPreview: (resourceId: string, anchor: number, target: number) => Block[] | null
  onRemove: (resourceId: string) => void
}

const kindOf = (run: DayRunDto) => (run.kind === 'free' ? 'free' : run.kind === 'past' ? 'past' : 'busy')

// screen-booking-calendar (55af0ab): one grid carries the hour labels, the bands and every half-hour's cell, so each
// label sits exactly on its line. Desktop: courts are rows and time runs across; phones and tablets (`vertical`): time
// runs down and courts are columns. A cell shows its time on hover, touch or focus; a chosen block is only filled.
export const Timeline = ({
  day,
  from,
  blocks: chosenBlocks,
  attributes,
  vertical,
  wide,
  onTap,
  onDrag,
  dragPreview,
  onRemove,
}: TimelineProps) => {
  const drag = useTimelineDrag(chosenBlocks, dragPreview, onDrag)
  const blocks = drag.shown ?? chosenBlocks
  const { t } = useTranslation()
  const settled = usePageSettled()
  const attributesOf = useCourtAttributes()
  const { width, ref } = useElementSize()
  const [more, setMore] = useState(true)
  const names = useRef<HTMLDivElement>(null)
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
  const room = width - calendar.timeColumn
  const boxed = vertical && width > 0 && courts * calendar.courtFit > room
  // Courts past what fits scroll sideways; the columns share the room so the next court always shows a part of itself.
  const shown = Math.max(1, Math.floor(room / calendar.courtMin - calendar.courtPeek))
  const column = boxed ? px(room / (shown + calendar.courtPeek)) : null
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
        gridTemplateColumns: `${px(calendar.timeColumn)} repeat(${String(courts)}, ${column ?? `minmax(${px(calendar.courtFit)}, ${px(calendar.courtMax)})`})`,
        gridTemplateRows: `auto ${px(calendar.spacerRow)} repeat(${String(steps)}, ${rowHeight})`,
      }
    : {
        gridTemplateColumns: `${px(labelColumn(wide, attributes))} repeat(${String(steps)}, minmax(0, ${px(calendar.cellMax)}))`,
        gridTemplateRows: `${px(calendar.headerRow)} repeat(${String(courts)}, ${rowHeight})`,
      }

  const label = (resource: (typeof resources)[number], court: number, style?: CSSProperties) => (
    <span key={`${resource.id}-label`} className={`lab ${step(court)}`} style={style}>
      <span>{resource.name}</span>
      {attributes && <OptionAttributes items={attributesOf(resource)} />}
    </span>
  )

  const scroll = (
    <Scroll
      ref={ref}
      boxed={boxed}
      more={boxed && more}
      onScroll={(event) => {
        const box = event.currentTarget
        setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1)
        if (names.current) names.current.style.transform = `translateX(${px(-box.scrollLeft)})`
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
        {...drag.handlers}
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
          ...(boxed ? [] : [label(resource, court, vertical ? { gridColumn: court + 2 } : { gridRow: court + 2 })]),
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
            if (run.kind !== 'free') {
              // Faint hour lines inside a booked or past bar, on the axis's hour ticks (owner 2026-10-30).
              const hourLines = Array.from({ length }, (_, index) => start + index * slotMinutes)
                .filter((minute) => minute > start && minute % MINUTES_PER_HOUR === 0)
                .map((minute) => (
                  <span
                    key={`${resource.id}-hl-${String(minute)}`}
                    className="hl"
                    aria-hidden
                    style={area(court, indexOf(minute))}
                  />
                ))
              return [band, ...hourLines]
            }
            const cells = Array.from({ length }, (_, index) => {
              const minute = start + index * slotMinutes
              const spot = { resourceId: resource.id, minute }
              const classes = [
                'z',
                index === 0 && 'first',
                index === length - 1 && 'last',
                minute % MINUTES_PER_HOUR === 0 && 'hr',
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
                    if (!drag.swallowed()) onTap(resource.id, minute)
                  }}
                  onContextMenu={(event) => {
                    // A right-click on a chosen block removes it; elsewhere the browser's menu stays (owner 2026-10-30).
                    if (!chosen(resource.id, minute)) return
                    event.preventDefault()
                    onRemove(resource.id)
                  }}
                >
                  <PlusIcon />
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

  // Sideways-scrolling courts keep their names in a row of their own, stuck to the top of the page while it scrolls
  // the day (the grid's own sticky row would only stick inside the sideways box).
  return boxed ? (
    <div>
      <StuckNames more={more} aria-hidden>
        <div ref={names}>
          <span />
          {resources.map((resource, court) => label(resource, court, { width: column ?? undefined }))}
        </div>
      </StuckNames>
      {scroll}
    </div>
  ) : (
    scroll
  )
}
