import { type KeyboardEvent, useId } from 'react'

import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { type AutosaveTextOptions, useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import { Field, Input, Label } from 'src/components/form/FormTextField.styles'

import { LabelLine } from './CompanyView.styles'

type CompanyFieldProps<V> = AutosaveTextOptions<V> & {
  label: string
  inputMode?: 'text' | 'numeric'
  autoComplete?: string
}

// A stacked field that saves on its own, on blur or Enter (G-P7): the status sits at the end of the label's line and
// takes no space.
export const CompanyField = <V,>({ label, inputMode, autoComplete = 'off', ...options }: CompanyFieldProps<V>) => {
  const id = useId()
  const { text, setText, input, status, invalid, commit, onAction } = useAutosaveText(options)
  return (
    <Field>
      <LabelLine>
        <Label htmlFor={id}>{label}</Label>
        <FieldSaveStatus place="title" status={status} onAction={onAction} />
      </LabelLine>
      <Input
        id={id}
        onSurface
        inputRef={input}
        value={text}
        error={invalid}
        autoComplete={autoComplete}
        onChange={(event) => {
          setText(event.target.value)
        }}
        onBlur={commit}
        inputProps={{
          inputMode,
          'aria-invalid': invalid,
          onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.currentTarget.blur()
          },
        }}
      />
    </Field>
  )
}
