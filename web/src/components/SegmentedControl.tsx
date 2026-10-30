import { type KeyboardEvent, type ReactNode, useRef } from 'react'

import { Segment, SEGMENTED_TRACK_CLASS, Track } from './SegmentedControl.styles'

// A segment with a `disabledReason` stays focusable but cannot be chosen; the reason is its tooltip.
type SegmentOption<T extends string> = { value: T; label: string; icon?: ReactNode; disabledReason?: string }

type SegmentedControlProps<T extends string> = {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  onSurface?: boolean
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

// A short fixed set of exclusive choices that apply immediately (language, appearance): a radio group, one tab
// stop, the arrow keys move the choice.
export const SegmentedControl = <T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  onSurface = false,
}: SegmentedControlProps<T>) => {
  const segments = useRef<(HTMLButtonElement | null)[]>([])
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEP[event.key]
    if (step === undefined) return
    event.preventDefault()
    const current = options.findIndex((option) => option.value === value)
    const count = options.length
    // The next segment in the arrow's direction that can be chosen, wrapping around.
    const next = options
      .map((_, offset) => (((current + step * (offset + 1)) % count) + count) % count)
      .find((index) => !options[index]?.disabledReason)
    const option = next === undefined ? undefined : options[next]
    if (next === undefined || !option) return
    segments.current[next]?.focus()
    onChange(option.value)
  }
  return (
    <Track
      role="radiogroup"
      aria-label={label}
      className={SEGMENTED_TRACK_CLASS}
      onSurface={onSurface}
      onKeyDown={onKeyDown}
    >
      {options.map((option, index) => (
        <Segment
          key={option.value}
          ref={(element: HTMLButtonElement | null) => {
            segments.current[index] = element
          }}
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          disabled={disabled}
          aria-disabled={option.disabledReason ? true : undefined}
          title={option.disabledReason}
          onClick={() => {
            if (option.value !== value && !option.disabledReason) onChange(option.value)
          }}
        >
          {option.icon}
          {option.label}
        </Segment>
      ))}
    </Track>
  )
}
