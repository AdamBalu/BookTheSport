import { type Control, Controller, type FieldPath } from 'react-hook-form'

import { CellInput } from 'src/components/CellInput'

import type { Codec } from './bookingRules.format'
import type { BookingRulesValues } from './bookingRules.schema'
import type { KeyboardEvent } from 'react'

type RuleCellProps = {
  control: Control<BookingRulesValues>
  name: FieldPath<BookingRulesValues>
  label: string
  codec: Codec
  centered?: boolean
  placeholder?: string
  disabled?: boolean
  errorId?: string
  onCommit?: () => void
}

// Mockup .ad-cell: one number of the rules typed with or without its unit; a valid number is rewritten with its unit
// on blur ("24" → "24 h"), so retyping the same value is no change. Blur or Enter commits it (`onCommit`). An invalid
// cell rings and points to its message.
export const RuleCell = ({
  control,
  name,
  label,
  codec,
  centered = true,
  placeholder,
  disabled = false,
  errorId,
  onCommit,
}: RuleCellProps) => (
  <Controller
    control={control}
    name={name}
    render={({ field, fieldState }) => {
      const value = typeof field.value === 'string' ? field.value : ''
      const invalid = fieldState.error !== undefined
      return (
        <CellInput
          centered={centered}
          name={field.name}
          inputRef={field.ref}
          value={value}
          onChange={field.onChange}
          onBlur={() => {
            const parsed = codec.parse(value)
            if (parsed !== null && codec.format(parsed) !== value) field.onChange(codec.format(parsed))
            field.onBlur()
            onCommit?.()
          }}
          disabled={disabled}
          placeholder={placeholder}
          error={invalid}
          fullWidth
          inputProps={{
            'aria-label': label,
            'aria-invalid': invalid,
            'aria-describedby': invalid ? errorId : undefined,
            inputMode: 'decimal',
            autoComplete: 'off',
            onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              event.currentTarget.blur()
            },
          }}
        />
      )
    }}
  />
)
