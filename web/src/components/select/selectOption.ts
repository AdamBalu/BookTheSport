import type { ReactNode } from 'react'

export type AppSelectOption<V extends string = string> = {
  value: V
  label: string
  caption?: string
  // A word beside the label, on its line ("· deaktivováno"); `caption` sits under it.
  note?: string
  disabledReason?: string
  icon?: ReactNode
  adornment?: ReactNode
  tooltip?: string
  // What the closed field reads, where it says more than the row ("Mix 8 · 1 800 Kč").
  fieldLabel?: string
  // The heading this option and the next ones stand under (mockup .pv-g); options of a group are next to each other.
  group?: string
  // A label that reads as no longer current (an ended or archived item), muted as the mockup's .lbl.muted.
  muted?: boolean
}

export const SEARCH_THRESHOLD = 10

export const optionId = (listboxId: string, index: number) => `${listboxId}-option-${index.toString()}`

// Keeps the keyboard-active option of a listbox in view.
export const scrollToOption = (listboxId: string) => (index: number) => {
  document.getElementById(optionId(listboxId, index))?.scrollIntoView({ block: 'nearest' })
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()

export const filterOptions = <V extends string>(options: readonly AppSelectOption<V>[], query: string) => {
  const needle = fold(query.trim())
  return needle ? options.filter((option) => fold(option.label).includes(needle)) : options
}

export const startsWith = (option: AppSelectOption, prefix: string) => fold(option.label).startsWith(fold(prefix))
