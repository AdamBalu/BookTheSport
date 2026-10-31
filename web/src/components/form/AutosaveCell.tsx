import { CellInput } from 'src/components/CellInput'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { type AutosaveTextOptions, useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import { bareNumberOnFocus, barNonNumberInput, editedNumber, numberInputMode, pasteNumber } from 'src/utils/numberInput'

import type { KeyboardEvent } from 'react'
import type { FieldSavePlace } from 'src/components/fieldSave/FieldSaveStatus.styles'

type AutosaveCellProps<V> = AutosaveTextOptions<V> & {
  label: string
  cell?: typeof CellInput
  place?: FieldSavePlace
  placeholder?: string
  // A whole number, with this unit if it has one (the coverage's minutes): edited bare and takes nothing but the number.
  wholeNumberUnit?: string
}

// One cell that saves on its own (D5): on blur or Enter, with its status inside it, or beside it for a value that fills
// it.
export const AutosaveCell = <V,>({
  label,
  cell: Cell = CellInput,
  place = 'cell',
  placeholder,
  wholeNumberUnit,
  ...options
}: AutosaveCellProps<V>) => {
  const { text, setText, input, status, invalid, commit, onAction } = useAutosaveText(options)
  const wholeNumber = wholeNumberUnit !== undefined

  return (
    <FieldSaveAnchor>
      <Cell
        centered
        fullWidth
        inputRef={input}
        value={text}
        placeholder={placeholder}
        error={invalid}
        onChange={(event) => {
          setText(wholeNumber ? editedNumber(event.target.value, text, 'whole') : event.target.value)
        }}
        onFocus={wholeNumber ? bareNumberOnFocus('whole', setText) : undefined}
        onBlur={commit}
        inputProps={{
          'aria-label': label,
          'aria-invalid': invalid,
          autoComplete: 'off',
          ...(wholeNumber && {
            inputMode: numberInputMode('whole'),
            onBeforeInput: barNonNumberInput('whole'),
            onPaste: pasteNumber('whole', [wholeNumberUnit], setText),
          }),
          onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.currentTarget.blur()
          },
        }}
      />
      <FieldSaveStatus place={place} status={status} onAction={onAction} />
    </FieldSaveAnchor>
  )
}
