import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useSelfCheckInCheckIn } from 'src/api/endpoints/self-check-in/self-check-in'
import { selfCheckInCheckInBodyQrRegExp } from 'src/api/zod/self-check-in/self-check-in.zod'
import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { CentreLogoMark } from 'src/components/CentreLogoMark'
import { AlertIcon, CheckIcon } from 'src/components/icons/icons'
import { HitMark } from 'src/components/qr-scan/QrScanner.styles'
import { useQrScan } from 'src/components/qr-scan/useQrScan'
import { clearKioskToken, readKioskToken } from 'src/utils/kioskToken'

import { KioskCountdown } from './KioskCountdown'
import { KioskMessage } from './KioskMessage'
import { kioskOutcomeOf, type KioskResultOutcome } from './kioskOutcome'
import { KioskResult } from './KioskResult'
import { Body, Head, Page, ScanFrame, ScanTitle } from './SelfCheckInView.styles'
import { UnpairedView } from './UnpairedView'

type PairedKioskProps = { token: string; onUnpaired: () => void }

// The camera stays on under a result, so the next customer does not wait for it; a code read meanwhile does nothing.
// Under "off" it keeps reading, since a scan is the only way the tablet learns it is on again, and the scanner returns
// by itself after a while, so the tablet does not keep saying "off" once the centre has turned self check-in back on.
const PairedKiosk = ({ token, onUnpaired }: PairedKioskProps) => {
  const { t } = useTranslation()
  const [outcome, setOutcome] = useState<KioskResultOutcome | null>(null)
  const [scans, setScans] = useState(0)
  const scan = useSelfCheckInCheckIn()
  const backToScanning = useEffectEvent(() => {
    setOutcome(null)
  })
  const off = outcome?.kind === 'off'
  useEffect(() => {
    if (!off) return undefined
    const timer = window.setTimeout(() => {
      backToScanning()
    }, mockupTokens.kiosk.offShownMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [off, scans])

  const show = (next: KioskResultOutcome | { kind: 'unpaired' }) => {
    if (next.kind === 'unpaired') {
      clearKioskToken()
      onUnpaired()
      return
    }
    setOutcome(next)
    setScans((count) => count + 1)
  }
  const camera = useQrScan({
    paused: scan.isPending || (outcome !== null && !off),
    onCode: (qr) => {
      // Any other QR the camera sees is not one of ours, and leaves the tablet with no request.
      if (!selfCheckInCheckInBodyQrRegExp.test(qr)) {
        show({ kind: 'unknown' })
        return
      }
      scan.mutate(
        { data: { qr }, headers: { 'X-Kiosk-Token': token } },
        {
          onSuccess: (result) => {
            show({ kind: 'done', result })
          },
          onError: (error) => {
            show(kioskOutcomeOf(error))
          },
        },
      )
    },
  })
  const cameraFailed = camera.state === 'denied' || camera.state === 'none' || camera.state === 'insecure'

  return (
    <>
      {outcome && <KioskResult key={`result-${String(scans)}`} outcome={outcome} />}
      {outcome && !off && (
        <KioskCountdown
          key={`countdown-${String(scans)}`}
          onDone={() => {
            setOutcome(null)
          }}
        />
      )}
      {!outcome && cameraFailed && (
        <KioskMessage warn icon={<AlertIcon />} title={t('selfCheckIn.camera.title')}>
          <Typography component="p">{t('selfCheckIn.camera.body')}</Typography>
        </KioskMessage>
      )}
      <ScanFrame data-hit={camera.hit} hidden={outcome !== null || cameraFailed}>
        <video ref={camera.video} muted playsInline aria-label={t('checkIn.camera.label')} />
        {camera.hit && (
          <HitMark aria-hidden>
            <CheckIcon />
          </HitMark>
        )}
      </ScanFrame>
      {!outcome && !cameraFailed && <ScanTitle>{t('selfCheckIn.scan')}</ScanTitle>}
    </>
  )
}

// screen-kiosk-self-check-in (G-K16–G-K19): the tablet by the entrance, without a signed-in user, in the centre's look.
export const SelfCheckInView = () => {
  const centre = useCentre()
  const [token, setToken] = useState(readKioskToken)
  return (
    <Page>
      <Head>
        <CentreLogoMark />
        <Typography variant="h2" component="p">
          {centre.name}
        </Typography>
      </Head>
      <Body>
        {token === null ? (
          <UnpairedView />
        ) : (
          <PairedKiosk
            token={token}
            onUnpaired={() => {
              setToken(null)
            }}
          />
        )}
      </Body>
    </Page>
  )
}
