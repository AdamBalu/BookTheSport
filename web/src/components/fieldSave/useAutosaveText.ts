import { useRef, useState } from 'react'

import { type FieldSaveError, runFieldSaveAction } from './fieldSave'
import { RefusedValue } from './refusedValue'
import { useFieldAutosave } from './useFieldAutosave'

import type { ZodType } from 'zod'

export type AutosaveTextOptions<V> = {
  initial: string
  schema: ZodType<V, string>
  // The text a valid value reads as once committed ("30" becomes "30 min").
  format: (value: V) => string
  save: (value: V) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
}

// A typed field that saves on its own, on blur: a value the client or the api refuses stays in the field with the error
// ring, and the X's tooltip has the reason and returns to it.
export const useAutosaveText = <V>({ initial, schema, format, save, describe }: AutosaveTextOptions<V>) => {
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
  return {
    text,
    setText,
    input,
    status: autosave.status,
    invalid: autosave.status.state === 'error' && autosave.status.error.action === 'fix',
    commit: () => {
      const parsed = schema.safeParse(text)
      const next = parsed.success ? format(parsed.data) : text
      setText(next)
      autosave.commit(next)
    },
    retry: autosave.retry,
    onAction: () => {
      runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => input.current?.focus() })
    },
  }
}
