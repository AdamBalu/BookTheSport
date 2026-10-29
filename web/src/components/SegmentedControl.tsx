import { Segment, Track } from './SegmentedControl.styles'

import type { ReactNode } from 'react'

type SegmentOption<T extends string> = { value: T; label: string; icon?: ReactNode }

type SegmentedControlProps<T extends string> = {
  label: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}

// A short fixed set of exclusive choices that apply immediately (language, appearance).
export const SegmentedControl = <T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: SegmentedControlProps<T>) => (
  <Track
    exclusive
    value={value}
    aria-label={label}
    disabled={disabled}
    onChange={(_, next: T | null) => {
      if (next !== null) onChange(next)
    }}
  >
    {options.map((option) => (
      <Segment key={option.value} value={option.value}>
        {option.icon}
        {option.label}
      </Segment>
    ))}
  </Track>
)
