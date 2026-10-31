import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { mockupTokens } from 'src/app/tokens'

import { Countdown, CountdownBar, CountdownText } from './SelfCheckInView.styles'

const SECOND_MS = 1000
const { resultSeconds } = mockupTokens.kiosk

// G-K18: a result stays this long, with the seconds and a bar that empties, then the tablet scans again.
export const KioskCountdown = ({ onDone }: { onDone: () => void }) => {
  const { t } = useTranslation()
  const [left, setLeft] = useState<number>(resultSeconds)
  const done = useEffectEvent(onDone)
  useEffect(() => {
    let remaining: number = resultSeconds
    const timer = window.setInterval(() => {
      remaining -= 1
      if (remaining > 0) {
        setLeft(remaining)
        return
      }
      window.clearInterval(timer)
      done()
    }, SECOND_MS)
    return () => {
      window.clearInterval(timer)
    }
  }, [])
  return (
    <Countdown>
      <CountdownBar aria-hidden>
        <i />
      </CountdownBar>
      <CountdownText>{t('selfCheckIn.countdown', { seconds: left })}</CountdownText>
    </Countdown>
  )
}
