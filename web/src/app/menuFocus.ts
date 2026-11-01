import type { KeyboardEvent } from 'react'

const ITEMS = '[role^="menuitem"]'
const STEP: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

// Opened with the pointer: the menu holds the focus, so the keys work and no item wears a focus ring for nothing.
export const focusMenu = (menu: HTMLElement | null) => {
  menu?.focus()
}

export const focusFirstMenuItem = (menu: HTMLElement | null) => {
  menu?.querySelector<HTMLElement>(ITEMS)?.focus()
}

const targetOf = (key: string, current: number, count: number) => {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const step = STEP[key]
  if (step === undefined) return undefined
  return current < 0 && step < 0 ? count - 1 : (current + step + count) % count
}

// A menu's items are one line for the arrow keys, around the ends, whichever group they sit in.
export const moveMenuFocus = (event: KeyboardEvent<HTMLElement>) => {
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(ITEMS))
  const target = targetOf(event.key, items.indexOf(document.activeElement as HTMLElement), items.length)
  if (target === undefined) return
  event.preventDefault()
  items[target]?.focus()
}
