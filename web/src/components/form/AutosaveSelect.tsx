import { useRef, useState } from 'react'

import { type FieldSaveError, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AppSelect } from 'src/components/select/AppSelect'

import { AutosaveFrame } from './AutosaveFrame'

import type { AppSelectOption } from 'src/components/select/selectOption'

type AutosaveSelectProps<V extends string> = {
  label: string
  initial: V | null
  options: readonly AppSelectOption<V>[]
  save: (value: V) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
  placeholder?: string
}

// A dropdown that saves on its own when picked, its status at the end of the label's line.
export const AutosaveSelect = <V extends string>({
  label,
  initial,
  options,
  save,
  describe,
  placeholder,
}: AutosaveSelectProps<V>) => {
  const frame = useRef<HTMLDivElement>(null)
  const [value, setValue] = useState(initial)
  const autosave = useFieldAutosave<V | null>({
    initial,
    save: (next) => (next === null ? Promise.resolve() : save(next)),
    describe,
  })
  return (
    <AutosaveFrame
      label={label}
      frameRef={frame}
      status={autosave.status}
      onAction={() => {
        runFieldSaveAction(autosave.status, {
          retry: autosave.retry,
          fix: () => frame.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(),
        })
      }}
    >
      <AppSelect<V>
        field
        onSurface
        label={label}
        sheetTitle={label}
        value={value}
        options={options}
        placeholder={placeholder}
        onChange={(next) => {
          setValue(next)
          autosave.commit(next)
        }}
      />
    </AutosaveFrame>
  )
}
