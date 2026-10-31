import { useRef, useState } from 'react'

import { CellInput } from 'src/components/CellInput'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { bareNumberOnFocus, barNonNumberInput, editedNumber, numberInputMode, pasteNumber } from 'src/utils/numberInput'

import { RefusedValue } from './refusedValue'

import type { KeyboardEvent } from 'react'
import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'
import type { FieldSavePlace } from 'src/components/fieldSave/FieldSaveStatus.styles'
import type { ZodType } from 'zod'

type ProviderCellProps<V> = {
  label: string
  initial: string
  schema: ZodType<V, string>
  // The text a valid value reads as once committed ("30" becomes "30 min").
  format: (value: V) => string
  save: (value: V) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
  cell?: typeof CellInput
  place?: FieldSavePlace
  placeholder?: string
  // A whole number with this unit (the coverage's minutes): edited bare and takes nothing but the number.
  wholeNumberUnit?: string
}

// One cell of a provider's card that saves on its own (D5): on blur or Enter, with its status inside it (or beside it, for a name that fills it). A value the
// client or the api refuses stays in the cell with the error ring; the X's tooltip has the reason and returns to it.
export const ProviderCell = <V,>({
  label,
  initial,
  schema,
  format,
  save,
  describe,
  cell: Cell = CellInput,
  place = 'cell',
  placeholder,
  wholeNumberUnit,
}: ProviderCellProps<V>) => {
  const [text, setText] = useState(initial)
  const input = useRef<HTMLInputElement>(null)
  const autosave = useFieldAutosave<string>({
    initial,
    save: (committed) => {
      const parsed = schema.safeParse(committed)
      return parsed.success ? save(parsed.data) : Promise.reject(new RefusedValue(parsed.error.issues[0]?.message))
    },
    describe,
  })
  const commit = () => {
    const parsed = schema.safeParse(text)
    const next = parsed.success ? format(parsed.data) : text
    setText(next)
    autosave.commit(next)
  }
  const wholeNumber = wholeNumberUnit !== undefined
  const invalid = autosave.status.state === 'error' && autosave.status.error.action === 'fix'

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
      <FieldSaveStatus
        place={place}
        status={autosave.status}
        onAction={() => {
          runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => input.current?.focus() })
        }}
      />
    </FieldSaveAnchor>
  )
}
