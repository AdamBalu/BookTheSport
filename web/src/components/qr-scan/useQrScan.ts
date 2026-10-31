import { useEffect, useRef, useState } from 'react'

import { useCameraState } from './useCameraState'

type QrScanOptions = {
  // A code read while paused does nothing (a result lies over the scanner); the camera keeps running, so the next scan
  // starts at once.
  paused?: boolean
  onCode: (code: string) => void
}

const REPEAT_IGNORED_MS = 3000

// A scanner's reading: the camera behind `video`, the hit a new code shows for a moment, and the rule that the same code
// is ignored for 3 s, also from the end of a pause, then read again; another code is handed over at once.
export const useQrScan = ({ paused = false, onCode }: QrScanOptions) => {
  const video = useRef<HTMLVideoElement>(null)
  const last = useRef<{ code: string; at: number } | null>(null)
  const hitTimer = useRef<number | undefined>(undefined)
  const [hit, setHit] = useState(false)

  const onDecoded = (code: string) => {
    const now = Date.now()
    const seen = last.current?.code === code ? last.current : null
    if (paused) {
      if (seen) last.current = { code, at: now }
      return
    }
    if (seen && now - seen.at < REPEAT_IGNORED_MS) return
    last.current = { code, at: now }
    setHit(true)
    window.clearTimeout(hitTimer.current)
    hitTimer.current = window.setTimeout(() => {
      setHit(false)
    }, REPEAT_IGNORED_MS)
    onCode(code)
  }

  const { state, retry } = useCameraState(video, onDecoded)
  useEffect(
    () => () => {
      window.clearTimeout(hitTimer.current)
    },
    [],
  )
  return { video, state, retry, hit }
}
