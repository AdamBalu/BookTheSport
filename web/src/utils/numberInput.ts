import type { FocusEvent, InputEvent } from 'react'

// `decimal` also lets through the two decimal signs an amount or a percentage is read with.
export type NumberKind = 'whole' | 'decimal'

const BARRED: Record<NumberKind, RegExp> = { whole: /\D/g, decimal: /[^\d.,]/g }

export const numberText = (text: string, kind: NumberKind) => text.replace(BARRED[kind], '')

export const numberInputMode = (kind: NumberKind) => (kind === 'whole' ? 'numeric' : 'decimal')

// What an edit leaves in a number field: its digits (a paste of "24 h před začátkem" is 24). An edit with none, a
// paste of plain words over the selection, changes nothing.
export const editedNumber = (typed: string, current: string, kind: NumberKind) => {
  const kept = numberText(typed, kind)
  return kept === '' && typed !== '' ? current : kept
}

// A barred key press does not reach the field at all, so the caret and the selection stay where they were. Only one
// character at a time: Chrome reports a paste here too, and a paste keeps its digits through `editedNumber`.
export const barNonNumberInput = (kind: NumberKind) => (event: InputEvent<HTMLInputElement>) => {
  if (event.data.length === 1 && numberText(event.data, kind) === '') event.preventDefault()
}

// A cell that shows its unit at rest ("24 h") is edited as the bare number. The input is written directly so that a
// Tab's select-all survives the change.
export const bareNumberOnFocus =
  (kind: NumberKind, onText: (text: string) => void) => (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const input = event.target
    const bare = numberText(input.value, kind)
    const selectedAll = input.selectionStart === 0 && input.selectionEnd === input.value.length
    if (bare !== input.value) input.value = bare
    onText(bare)
    if (selectedAll) input.select()
  }
