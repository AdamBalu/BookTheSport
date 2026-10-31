import { useEffect, useEffectEvent } from 'react'
import { modalClasses } from '@mui/material'

import { checkInLookupBodyQrRegExp } from 'src/api/zod/check-in/check-in.zod'
import { useRepeatGuard } from 'src/components/qr-scan/useRepeatGuard'

// A scanner types far faster than a person, and shorter than the search's debounce, so no search starts on a scan.
const BURST_GAP_MS = 100
// A scanner set to pause before its Enter: that Enter still belongs to the scan, not to whatever has the focus.
const TRAILING_ENTER_MS = 500

const isCode = (text: string) => checkInLookupBodyQrRegExp.test(text)

// What a US layout types on this physical key; anything else cannot be part of a code. A scanner set to US sends these
// keys whatever the computer's layout makes of them: on a Czech one the digits come out as ěščřž and y and z swap.
const onUsLayout = ({ code, shiftKey }: KeyboardEvent) => {
  if (code === 'Minus') return shiftKey ? '_' : '-'
  const letter = /^Key([A-Z])$/.exec(code)?.[1]
  if (letter) return shiftKey ? letter : letter.toLowerCase()
  const digit = /^Digit([0-9])$/.exec(code)?.[1]
  return digit && !shiftKey ? digit : ' '
}

export const SCAN_THROUGH_ATTRIBUTE = 'data-scan-through'

// Every dialog, sheet, menu and date popup is a modal in a portal of its own, whatever has the focus. The search's name
// list is not one: a scan over it still counts, and neither is a sheet that waits for the next code.
const underModal = () =>
  document.querySelector(`.${modalClasses.root}:not(.${modalClasses.hidden}):not([${SCAN_THROUGH_ATTRIBUTE}])`) !== null

type DeskScannerOptions = {
  // As the camera's: a code read while paused does nothing.
  paused: boolean
  // A code came in, repeated or not: its characters may lie in the focused field.
  onRead: () => void
  onCode: (code: string) => void
}

// A USB scanner at the desk (keyboard wedge) types the code into whatever has the focus, usually with an Enter after it,
// so the keys are read before anything on the page gets them. Its Enter never reaches the focused button or row, which
// may belong to the booking before. Under an open dialog or popup a code acts on nothing. A name typed in the search never has
// the code's shape, and a code typed slowly or pasted counts with its Enter or at once. A burst is read twice, by its
// characters and by its physical keys; the characters win when they have the shape.
export const useDeskScanner = ({ paused, onRead, onCode }: DeskScannerOptions) => {
  const pass = useRepeatGuard()
  const read = useEffectEvent((code: string) => {
    const blocked = underModal()
    if (!blocked) onRead()
    if (pass(code, paused || blocked)) onCode(code)
  })

  useEffect(() => {
    let byKey = ''
    let byCode = ''
    let lastKeyAt = 0
    let readAt: number | null = null
    let idle: number | undefined

    const forgetBurst = () => {
      byKey = ''
      byCode = ''
    }

    const swallow = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }

    const onEnter = (event: KeyboardEvent) => {
      const typed = event.target instanceof HTMLInputElement && !underModal() ? event.target.value.trim() : ''
      const code = [byKey, byCode].find(isCode) ?? typed
      const trailing = readAt !== null && event.timeStamp - readAt <= TRAILING_ENTER_MS
      forgetBurst()
      readAt = null
      if (isCode(code)) {
        swallow(event)
        read(code)
      } else if (trailing) swallow(event)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      window.clearTimeout(idle)
      if (event.key === 'Enter') {
        onEnter(event)
        return
      }
      if (event.key === 'Shift') return
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey) {
        forgetBurst()
        return
      }
      if (event.timeStamp - lastKeyAt > BURST_GAP_MS) forgetBurst()
      byKey += event.key
      byCode += onUsLayout(event)
      lastKeyAt = event.timeStamp
      const code = [byKey, byCode].find(isCode)
      if (code === undefined) return
      idle = window.setTimeout(() => {
        forgetBurst()
        readAt = lastKeyAt
        read(code)
      }, BURST_GAP_MS)
    }

    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text').trim() ?? ''
      if (!isCode(text) || underModal()) return
      swallow(event)
      read(text)
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('paste', onPaste, true)
    return () => {
      window.clearTimeout(idle)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('paste', onPaste, true)
    }
  }, [])
}
