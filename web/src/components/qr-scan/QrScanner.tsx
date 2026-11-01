import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { AlertIcon, CheckIcon, LockIcon, ScanIcon } from 'src/components/icons/icons'
import { StateIcon } from 'src/components/StateIcon'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { CameraBody, CameraCard, Caption, Frame, HitMark } from './QrScanner.styles'
import { useQrScan } from './useQrScan'

type QrScannerProps = {
  caption: string
  paused?: boolean
  onCode: (code: string) => void
}

// G-K1: the camera with its frame and each state it can be in.
export const QrScanner = ({ caption, paused = false, onCode }: QrScannerProps) => {
  const { t } = useTranslation()
  const { video, state, retry, hit } = useQrScan({ paused, onCode })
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
