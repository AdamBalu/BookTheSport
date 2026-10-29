import { type KeyboardEvent, useRef, useState } from 'react'

import { type AppSelectOption, startsWith } from './selectOption'

const TYPEAHEAD_RESET_MS = 500

type ListboxNavigation<V extends string> = {
  options: readonly AppSelectOption<V>[]
  initialIndex: number
  typeahead: boolean
  onPick: (option: AppSelectOption<V>) => void
  onActiveChange: (index: number) => void
}

export const useListboxNavigation = <V extends string>({
  options,
  initialIndex,
  typeahead,
  onPick,
  onActiveChange,
}: ListboxNavigation<V>) => {
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const buffer = useRef({ text: '', at: 0 })
  const last = options.length - 1
  const active = Math.min(activeIndex, last)

  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(index, last))
    setActiveIndex(next)
    onActiveChange(next)
  }

  const findByPrefix = (key: string, at: number) => {
    const fresh = at - buffer.current.at > TYPEAHEAD_RESET_MS
    const text = fresh ? key : buffer.current.text + key
    buffer.current = { text, at }
    const start = text.length === 1 ? active + 1 : active
    const order = options.map((_, offset) => (start + offset) % options.length)
    return order.find((index) => {
      const option = options[index]
      return option !== undefined && startsWith(option, text)
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const navigation: Partial<Record<string, number>> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      Home: 0,
      End: last,
    }
    const target = navigation[event.key]
    if (target !== undefined) {
      event.preventDefault()
      moveTo(target)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const option = options[active]
      if (option && !option.disabledReason) onPick(option)
      return
    }
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
    if (typeahead && printable && event.key !== ' ') {
      const match = findByPrefix(event.key, event.timeStamp)
      if (match !== undefined) moveTo(match)
    }
  }

  return { activeIndex: active, setActiveIndex, onKeyDown }
}
