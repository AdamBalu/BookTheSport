import { type RefObject, useEffect, useEffectEvent, useState } from 'react'

import type QrScannerLibrary from 'qr-scanner'

export type CameraState = 'asking' | 'denied' | 'none' | 'insecure' | 'scanning'

const MAX_SCANS_PER_SECOND = 8

const ignoreDecodeError = () => undefined

// The camera behind the video element (G-K1). The scanner library loads as its own chunk with the first camera; a
// hidden tab or a left screen releases the camera, coming back resumes it. The library reports a refused and a missing
// camera alike, so a failed start asks whether a camera exists at all. It reads light-on-dark codes too: a code shown on
// a phone in dark mode, or printed inverted, still checks in.
export const useCameraState = (video: RefObject<HTMLVideoElement | null>, onDecoded: (data: string) => void) => {
  const secure = window.isSecureContext
  const [state, setState] = useState<CameraState>(secure ? 'asking' : 'insecure')
  const [attempt, setAttempt] = useState(0)
  const decoded = useEffectEvent(onDecoded)

  useEffect(() => {
    const element = video.current
    if (!element || !secure) return undefined
    let disposed = false
    const gone = () => disposed
    let scanner: QrScannerLibrary | null = null
    const begin = async () => {
      const { default: QrScanner } = await import('qr-scanner')
      if (gone()) return
      scanner = new QrScanner(
        element,
        (result) => {
          decoded(result.data)
        },
        {
          returnDetailedScanResult: true,
          preferredCamera: 'environment',
          maxScansPerSecond: MAX_SCANS_PER_SECOND,
          onDecodeError: ignoreDecodeError,
        },
      )
      scanner.setInversionMode('both')
      try {
        await scanner.start()
        if (!gone()) setState('scanning')
      } catch {
        const hasCamera = await QrScanner.hasCamera()
        if (!gone()) setState(hasCamera ? 'denied' : 'none')
      }
    }
    void begin()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') scanner?.stop()
      else void scanner?.start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      scanner?.stop()
      scanner?.destroy()
    }
  }, [video, attempt, secure])

  return {
    state,
    retry: () => {
      setState('asking')
      setAttempt((count) => count + 1)
    },
  }
}
