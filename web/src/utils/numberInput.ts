import type { ClipboardEvent, FocusEvent, InputEvent } from 'react'

// `decimal` also lets through the two decimal signs an amount or a percentage is read with.
export type NumberKind = 'whole' | 'decimal'

const BARRED: Record<NumberKind, RegExp> = { whole: /\D/g, decimal: /[^\d.,]/g }
// One number and whatever follows it. Thousands may be grouped as the app shows them ("1 000", in a decimal field also
// "1,000.50").
const PASTED: Record<NumberKind, RegExp> = {
  whole: /^(\d{1,3}(?:\s\d{3})+|\d+)(?!\d)\s*(.*)$/u,
  decimal: /^(\d{1,3}(?:[\s.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?!\d)\s*(.*)$/u,
}
const SPACES = /\s+/gu

export const numberText = (text: string, kind: NumberKind) => text.replace(BARRED[kind], '')

export const numberInputMode = (kind: NumberKind) => (kind === 'whole' ? 'numeric' : 'decimal')

const isUnit = (word: string, units: readonly string[]) =>
  units.some((unit) => unit.toLocaleLowerCase() === word.toLocaleLowerCase())

// A currency written before the amount ("€12.50"), as the app shows it in some languages, reads as one written after it.
const withoutLeadingUnit = (text: string, units: readonly string[]) => {
  const unit = units.find((known) => text.toLocaleLowerCase().startsWith(known.toLocaleLowerCase()))
  return unit && /^\s*\d/u.test(text.slice(unit.length)) ? text.slice(unit.length).trimStart() : text
}

// The number a paste stands for: a plain number the field allows, bare or with one of the field's own units, which words
// may follow ("24", "24 h", "24 h před začátkem"). Anything else is null: "12,5" in a whole-number field, "10 min" in an
// hours field.
export const pastedNumber = (text: string, kind: NumberKind, units: readonly string[] = []) => {
  const match = PASTED[kind].exec(withoutLeadingUnit(text.trim(), units))
  if (!match) return null
  const [word = '', ...words] = (match[2] ?? '').split(SPACES)
  if (word !== '' && !isUnit(word, units)) return null
  if (words.some((other) => /\d/u.test(other))) return null
  return (match[1] ?? '').replace(SPACES, '')
}

// A paste goes in at the selection only as its number; a refused one changes nothing. The input is written directly so
// that the caret lands behind the number.
export const pasteNumber =
  (kind: NumberKind, units: readonly string[], onText: (text: string) => void) =>
  (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    const number = pastedNumber(event.clipboardData.getData('text'), kind, units)
    if (number === null) return
    const input = event.currentTarget
    input.setRangeText(number, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end')
    onText(input.value)
  }

// What an edit other than a paste (a drop, a browser's autofill) leaves in a number field: its digits. An edit with
// none changes nothing.
export const editedNumber = (typed: string, current: string, kind: NumberKind) => {
  const kept = numberText(typed, kind)
  return kept === '' && typed !== '' ? current : kept
}

// A barred key press does not reach the field at all, so the caret and the selection stay where they were. Only one
// character at a time: a drop is reported here too, and keeps its digits through `editedNumber`.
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
