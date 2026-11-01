import { useId } from 'react'

import { type AutosaveTextOptions, useAutosaveText } from 'src/components/fieldSave/useAutosaveText'

import { AutosaveFrame } from './AutosaveFrame'
import { AutosaveInput } from './AutosaveInput'

import type { NumberKind } from 'src/utils/numberInput'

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
  autoComplete,
  placeholder,
  hint,
  number,
  ...options
}: AutosaveFieldProps<V>) => {
  const id = useId()
  const field = useAutosaveText(options)
  return (
    <AutosaveFrame label={label} htmlFor={id} status={field.status} onAction={field.onAction} hint={hint}>
      <AutosaveInput
        field={field}
        id={id}
        inputMode={inputMode}
        autoComplete={autoComplete}
        placeholder={placeholder}
        number={number}
      />
    </AutosaveFrame>
  )
}
