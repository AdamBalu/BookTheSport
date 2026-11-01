import { type KeyboardEvent, useId } from 'react'

import { type AutosaveTextOptions, useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import {
  bareNumberOnFocus,
  barNonNumberInput,
  editedNumber,
  numberInputMode,
  type NumberKind,
  pasteNumber,
} from 'src/utils/numberInput'

import { AutosaveFrame } from './AutosaveFrame'
import { Input, Unit } from './FormTextField.styles'

type AutosaveFieldProps<V> = AutosaveTextOptions<V> & {
  label: string
  inputMode?: 'text' | 'numeric'
  autoComplete?: string
  placeholder?: string
  hint?: string
  // A number with this unit in the field: it takes nothing but the number and is edited bare.
  number?: { kind: NumberKind; unit?: string }
}

// A stacked field that saves on its own, on blur or Enter (G-P7): the status sits at the end of the label's line and
// takes no space.
export const AutosaveField = <V,>({
  label,
  inputMode,
  autoComplete = 'off',
  placeholder,
  hint,
  number,
  ...options
}: AutosaveFieldProps<V>) => {
  const id = useId()
  const { text, setText, input, status, invalid, commit, onAction } = useAutosaveText(options)
  return (
    <AutosaveFrame label={label} htmlFor={id} status={status} onAction={onAction} hint={hint}>
      <Input
        id={id}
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
    </AutosaveFrame>
  )
}
