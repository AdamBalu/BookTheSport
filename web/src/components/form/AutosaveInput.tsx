import {
  bareNumberOnFocus,
  barNonNumberInput,
  editedNumber,
  numberInputMode,
  type NumberKind,
  pasteNumber,
} from 'src/utils/numberInput'

import { Input, Unit } from './FormTextField.styles'

import type { KeyboardEvent } from 'react'
import type { useAutosaveText } from 'src/components/fieldSave/useAutosaveText'

type AutosaveInputProps<V> = {
  field: ReturnType<typeof useAutosaveText<V>>
  id?: string
  // Its name where no label element stands for it.
  label?: string
  className?: string
  inputMode?: 'text' | 'numeric'
  autoComplete?: string
  placeholder?: string
  // A number with this unit in the field: it takes nothing but the number and is edited bare.
  number?: { kind: NumberKind; unit?: string }
}

// The input of a field that saves on its own, on blur or Enter.
export const AutosaveInput = <V,>({
  field: { text, setText, input, invalid, commit },
  id,
  label,
  className,
  inputMode,
  autoComplete = 'off',
  placeholder,
  number,
}: AutosaveInputProps<V>) => (
  <Input
    id={id}
    className={className}
    onSurface
    inputRef={input}
    value={text}
    error={invalid}
    autoComplete={autoComplete}
    placeholder={placeholder}
    endAdornment={number?.unit && <Unit>{number.unit}</Unit>}
    onChange={(event) => {
      setText(number ? editedNumber(event.target.value, text, number.kind) : event.target.value)
    }}
    onFocus={number && bareNumberOnFocus(number.kind, setText)}
    onBlur={commit}
    inputProps={{
      'aria-label': label,
      inputMode: number ? numberInputMode(number.kind) : inputMode,
      'aria-invalid': invalid,
      onBeforeInput: number && barNonNumberInput(number.kind),
      onPaste: number && pasteNumber(number.kind, number.unit ? [number.unit] : [], setText),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      },
    }}
  />
)
