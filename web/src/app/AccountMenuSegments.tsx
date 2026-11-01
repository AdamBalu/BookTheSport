import { type ReactNode, useId } from 'react'
import { Typography } from '@mui/material'

import { Segment } from 'src/components/SegmentedControl.styles'

import { CompactTrack, MenuGroup } from './AccountMenu.styles'

type AccountMenuSegmentsProps<T extends string> = {
  label: string
  value: T
  options: { value: T; label: string; icon?: ReactNode }[]
  onChange: (value: T) => void
}

// The segmented control's look with a menu's roles: a menu may not hold the control's radio group, so its choices are
// items of the menu.
export const AccountMenuSegments = <T extends string>({
  label,
  value,
  options,
  onChange,
}: AccountMenuSegmentsProps<T>) => {
  const labelId = useId()
  return (
    <MenuGroup role="group" aria-labelledby={labelId}>
      <Typography id={labelId} variant="caption" component="p">
        {label}
      </Typography>
      <CompactTrack onSurface>
        {options.map((option) => (
          <Segment
            key={option.value}
            role="menuitemradio"
            aria-checked={option.value === value}
            onClick={() => {
              if (option.value !== value) onChange(option.value)
            }}
          >
            {option.icon}
            {option.label}
          </Segment>
        ))}
      </CompactTrack>
    </MenuGroup>
  )
}
