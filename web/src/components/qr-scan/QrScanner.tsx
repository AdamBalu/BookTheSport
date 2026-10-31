import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { AlertIcon, CheckIcon, LockIcon, ScanIcon } from 'src/components/icons/icons'
import { StateIcon } from 'src/components/StateIcon'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { CameraBody, CameraCard, Caption, Frame, HitMark } from './QrScanner.styles'
import { useCameraState } from './useCameraState'

type QrScannerProps = {
  caption: string
  // A code read while paused does nothing (a result sheet lies over the scanner); the camera keeps running, so the next
  // scan starts at once.
  paused?: boolean
  onCode: (code: string) => void
}

const REPEAT_IGNORED_MS = 3000

// G-K1: the camera with its frame and each state it can be in. The same code is ignored for 3 s, also from the end of a
// pause, then read again; another code is handed over at once.
export const QrScanner = ({ caption, paused = false, onCode }: QrScannerProps) => {
  const { t } = useTranslation()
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
  const { showLoader: asking } = useLoaderVisibility(state === 'asking')
  const failed = state === 'denied' || state === 'none' || state === 'insecure'

  return (
    <>
      {failed && (
        <CameraCard role="status">
          <StateIcon warn>{state === 'insecure' ? <LockIcon /> : <AlertIcon />}</StateIcon>
          <Typography variant="subtitle1">{t(`checkIn.camera.${state}Title`)}</Typography>
          <CameraBody>{t(`checkIn.camera.${state}Body`)}</CameraBody>
          {state === 'denied' && (
            <Button variant="text" size="small" onClick={retry}>
              {t('checkIn.camera.retry')}
            </Button>
          )}
        </CameraCard>
      )}
      {asking && !failed && (
        <CameraCard role="status">
          <StateIcon>
            <ScanIcon />
          </StateIcon>
          <Typography variant="subtitle1">{t('checkIn.camera.askingTitle')}</Typography>
          <CameraBody>{t('checkIn.camera.askingBody')}</CameraBody>
        </CameraCard>
      )}
      <Frame data-hit={hit} hidden={failed || asking}>
        <video ref={video} muted playsInline aria-label={t('checkIn.camera.label')} />
        {hit && (
          <HitMark aria-hidden>
            <CheckIcon />
          </HitMark>
        )}
      </Frame>
      {!failed && !asking && <Caption role="status">{hit ? t('checkIn.scan.hit') : caption}</Caption>}
    </>
  )
}
