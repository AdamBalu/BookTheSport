import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { dayRuns, pickDay, previewDays, WEEK } from 'src/utils/dayRange'

import { DayDivider, DayRow, DaySquare, HolidayChip, LiveRegion } from './DayRangePicker.styles'
import { ErrorText, Field, Label } from './form/FormTextField.styles'

import type { TFunction } from 'i18next'

export type DaySelection = { weekdays: number[]; publicHoliday: boolean }

type DayRangePickerProps = {
  label: string
  value: DaySelection
  onChange: (value: DaySelection) => void
  // The line under the picker once days are chosen ("Přidá se k řádkům Po–Pá."); the empty and waiting lines are the
  // picker's own.
  describe: (value: DaySelection) => string
  error?: string
}

const STEP: Record<string, (index: number) => number> = {
  ArrowRight: (index) => Math.min(WEEK.length - 1, index + 1),
  ArrowLeft: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: () => WEEK.length - 1,
}

const DAY_ATTRIBUTE = 'data-day'

// The day square under a pointer (a captured touch keeps reporting to the square it started on).
const dayAt = (event: PointerEvent) => {
  const day = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest(`[${DAY_ATTRIBUTE}]`)
    ?.getAttribute(DAY_ATTRIBUTE)
  return day ? Number(day) : null
}

const announce = ({ weekdays, publicHoliday }: DaySelection, t: TFunction) => {
  const days = dayRuns(weekdays)
    .map(([from, to]) =>
      from === to
        ? t(`components.dayRange.day.${String(from)}`)
        : `${t(`components.dayRange.day.${String(from)}`)}–${t(`components.dayRange.day.${String(to)}`)}`,
    )
    .join(', ')
  if (days === '' && !publicHoliday) return t('components.dayRange.live.none')
  if (days === '') return t('components.dayRange.live.chosen', { days: t('components.dayRange.holidays') })
  return t(publicHoliday ? 'components.dayRange.live.chosenWithHolidays' : 'components.dayRange.live.chosen', { days })
}

// G4-days: seven weekday squares and a "Svátky" toggle. Two clicks, or a press dragged across the days (either way,
// mouse or touch), choose a range (in week order, never over the weekend), the same day twice one day; Ctrl/⌘ + click, a long press or Ctrl + Space toggles single days. One tab
// stop: the arrows, Home and End move, Enter or Space picks; a live region says what is chosen.
export const DayRangePicker = ({ label, value, onChange, describe, error }: DayRangePickerProps) => {
  const { t } = useTranslation()
  const labelId = useId()
  const lineId = useId()
  const [anchor, setAnchor] = useState<number | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const [live, setLive] = useState('')
  const squares = useRef<(HTMLButtonElement | null)[]>([])
  const press = useRef<{ timer?: number; fired: boolean }>({ fired: false })
  // A press that moves to another day drags a range; its pointer stays captured by the square it started on.
  const drag = useRef<{ start: number; moved: boolean } | null>(null)

  const pick = (day: number, single: boolean) => {
    const next = pickDay({ days: value.weekdays, anchor }, day, single)
    const selection = { ...value, weekdays: next.days }
    setAnchor(next.anchor)
    setHovered(null)
    onChange(selection)
    setLive(
      next.anchor === null
        ? announce(selection, t)
        : t('components.dayRange.live.start', { day: t(`components.dayRange.day.${String(day)}`) }),
    )
  }
  const toggleHoliday = () => {
    const selection = { ...value, publicHoliday: !value.publicHoliday }
    setAnchor(null)
    onChange(selection)
    setLive(announce(selection, t))
  }
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const day = WEEK[index] ?? 1
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      pick(day, event.ctrlKey || event.metaKey)
      return
    }
    const step = STEP[event.key]
    if (!step) return
    event.preventDefault()
    const next = step(index)
    setFocused(next)
    if (anchor !== null) setHovered(WEEK[next] ?? null)
    squares.current[next]?.focus()
  }
  const endPress = () => {
    window.clearTimeout(press.current.timer)
  }
  const startDrag = (event: PointerEvent<HTMLButtonElement>, day: number) => {
    press.current.fired = false
    if (event.button !== 0 || event.ctrlKey || event.metaKey) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { start: day, moved: false }
  }
  const moveDrag = (event: PointerEvent) => {
    const current = drag.current
    const day = current && dayAt(event)
    if (!current || day === null || (!current.moved && day === current.start)) return
    // The first move is the range's first click: its start alone is chosen while the rest is previewed.
    if (!current.moved) onChange({ ...value, weekdays: [current.start] })
    current.moved = true
    endPress()
    setAnchor(current.start)
    setHovered(day)
  }
  const endDrag = (event: PointerEvent) => {
    const current = drag.current
    drag.current = null
    if (!current?.moved) return
    const day = dayAt(event) ?? hovered ?? current.start
    press.current.fired = true
    const range = pickDay({ days: [current.start], anchor: current.start }, day, false)
    const selection = { ...value, weekdays: range.days }
    setAnchor(null)
    setHovered(null)
    onChange(selection)
    setLive(announce(selection, t))
  }

  const preview = previewDays(anchor, hovered)
  const empty = value.weekdays.length === 0 && !value.publicHoliday
  const line =
    anchor !== null ? t('components.dayRange.waiting') : empty ? t('components.dayRange.empty') : describe(value)
  const tabStop =
    focused ??
    Math.max(
      0,
      WEEK.findIndex((day) => value.weekdays.includes(day)),
    )

  return (
    <Field>
      <Label as="span" id={labelId}>
        {label}
      </Label>
      <DayRow
        role="group"
        aria-labelledby={labelId}
        aria-describedby={lineId}
        onMouseLeave={() => {
          setHovered(null)
        }}
      >
        {WEEK.map((day, index) => (
          <DaySquare
            key={day}
            ref={(element: HTMLButtonElement | null) => {
              squares.current[index] = element
            }}
            aria-label={t(`components.dayRange.dayFull.${String(day)}`)}
            aria-pressed={value.weekdays.includes(day)}
            data-preview={preview.includes(day) && day !== anchor}
            data-hovered={anchor !== null && hovered === day && day !== anchor}
            tabIndex={index === tabStop ? 0 : -1}
            onFocus={() => {
              setFocused(index)
            }}
            onMouseEnter={() => {
              setHovered(day)
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index)
            }}
            data-day={day}
            onPointerDown={(event) => {
              startDrag(event, day)
              if (event.pointerType !== 'touch') return
              press.current.timer = window.setTimeout(() => {
                press.current.fired = true
                pick(day, true)
              }, mockupTokens.dayRange.longPressMs)
            }}
            onPointerMove={moveDrag}
            onPointerUp={(event) => {
              endPress()
              endDrag(event)
            }}
            onPointerCancel={() => {
              endPress()
              drag.current = null
            }}
            onLostPointerCapture={() => {
              drag.current = null
            }}
            onContextMenu={(event) => {
              if (press.current.fired) event.preventDefault()
            }}
            onClick={(event) => {
              if (press.current.fired) {
                press.current.fired = false
                return
              }
              pick(day, event.ctrlKey || event.metaKey)
            }}
          >
            {t(`components.dayRange.day.${String(day)}`)}
          </DaySquare>
        ))}
        <DayDivider aria-hidden />
        <HolidayChip onSurface aria-pressed={value.publicHoliday} onClick={toggleHoliday}>
          {t('components.dayRange.holidays')}
        </HolidayChip>
      </DayRow>
      <Typography id={lineId} variant="caption" component="p">
        {line}
      </Typography>
      {error && <ErrorText role="alert">{error}</ErrorText>}
      <LiveRegion aria-live="polite">{live}</LiveRegion>
    </Field>
  )
}
