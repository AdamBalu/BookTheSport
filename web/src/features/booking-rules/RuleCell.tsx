import { useState } from 'react'
import { type Control, Controller, type FieldPath } from 'react-hook-form'

import { CellInput } from 'src/components/CellInput'
import {
  bareNumberOnFocus,
  barNonNumberInput,
  editedNumber,
  numberInputMode,
  numberText,
  pasteNumber,
} from 'src/utils/numberInput'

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

// Mockup .ad-cell: one number of the rules. It shows the bare number while focused and takes nothing else; a valid
// number is rewritten with its unit on blur ("24" → "24 h"), so retyping the same value is no change. Blur or Enter
// commits it (`onCommit`). An invalid cell rings and points to its message. Focus changes only what is shown, never
// the form: a removed tier row hands focus to the next row before the rows have their new paths.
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
}: RuleCellProps) => {
  const [editing, setEditing] = useState(false)
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const value = typeof field.value === 'string' ? field.value : ''
        const shown = editing ? numberText(value, codec.kind) : value
        const invalid = fieldState.error !== undefined
        return (
          <CellInput
            centered={centered}
            name={field.name}
            inputRef={field.ref}
            value={shown}
            onChange={(event) => {
              field.onChange(editedNumber(event.target.value, shown, codec.kind))
            }}
            onFocus={bareNumberOnFocus(codec.kind, () => {
              setEditing(true)
            })}
            onBlur={() => {
              setEditing(false)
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
              inputMode: numberInputMode(codec.kind),
              autoComplete: 'off',
              onBeforeInput: barNonNumberInput(codec.kind),
              onPaste: pasteNumber(codec.kind, codec.units, field.onChange),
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
}
