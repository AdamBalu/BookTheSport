import { useEffect, useEffectEvent } from 'react'
import { dialogClasses } from '@mui/material'

import { checkInLookupBodyQrRegExp } from 'src/api/zod/check-in/check-in.zod'
import { useRepeatGuard } from 'src/components/qr-scan/useRepeatGuard'

// A scanner types far faster than a person, and shorter than the search's debounce, so no search starts on a scan.
const BURST_GAP_MS = 100
// A scanner set to pause before its Enter: that Enter still belongs to the scan, not to whatever has the focus.
const TRAILING_ENTER_MS = 500

const isCode = (text: string) => checkInLookupBodyQrRegExp.test(text)

const inDialog = () => Boolean(document.activeElement?.closest(`.${dialogClasses.root}`))

type DeskScannerOptions = {
  // As the camera's: a code read while paused does nothing.
  paused: boolean
  // A code came in, repeated or not: its characters may lie in the focused field.
  onRead: () => void
  onCode: (code: string) => void
}

// A USB scanner at the desk (keyboard wedge) types the code into whatever has the focus, usually with an Enter after it,
// so the keys are read before anything on the page gets them. Its Enter never reaches the focused button or row, which
// may belong to the booking before. Under an open dialog a code acts on nothing. A name typed in the search never has
// the code's shape, and a code typed slowly or pasted counts with its Enter or at once.
export const useDeskScanner = ({ paused, onRead, onCode }: DeskScannerOptions) => {
  const pass = useRepeatGuard()
  const read = useEffectEvent((code: string) => {
    const dialog = inDialog()
    if (!dialog) onRead()
    if (pass(code, paused || dialog)) onCode(code)
  })

  useEffect(() => {
    let burst = ''
    let lastKeyAt = 0
    let readAt: number | null = null
    let idle: number | undefined

    const swallow = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }

    const onEnter = (event: KeyboardEvent) => {
      const typed = event.target instanceof HTMLInputElement && !inDialog() ? event.target.value.trim() : ''
      const code = isCode(burst) ? burst : typed
      const trailing = readAt !== null && event.timeStamp - readAt <= TRAILING_ENTER_MS
      burst = ''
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
        burst = ''
        return
      }
      if (event.timeStamp - lastKeyAt > BURST_GAP_MS) burst = ''
      burst += event.key
      lastKeyAt = event.timeStamp
      if (!isCode(burst)) return
      const code = burst
      idle = window.setTimeout(() => {
        burst = ''
        readAt = lastKeyAt
        read(code)
      }, BURST_GAP_MS)
    }

    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text').trim() ?? ''
      if (!isCode(text) || inDialog()) return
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
