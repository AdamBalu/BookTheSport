import { useEffect, useRef, useState } from 'react'

import { useCameraState } from './useCameraState'
import { REPEAT_IGNORED_MS, useRepeatGuard } from './useRepeatGuard'

type QrScanOptions = {
  // A code read while paused does nothing (a result lies over the scanner); the camera keeps running, so the next scan
  // starts at once.
  paused?: boolean
  onCode: (code: string) => void
}

// A scanner's reading: the camera behind `video`, the hit a new code shows for a moment, and `useRepeatGuard`'s rule.
export const useQrScan = ({ paused = false, onCode }: QrScanOptions) => {
  const video = useRef<HTMLVideoElement>(null)
  const pass = useRepeatGuard()
  const hitTimer = useRef<number | undefined>(undefined)
  const [hit, setHit] = useState(false)

  const onDecoded = (code: string) => {
    if (!pass(code, paused)) return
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
