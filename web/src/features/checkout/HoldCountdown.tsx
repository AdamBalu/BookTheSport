import { Trans } from 'react-i18next'

import { ClockIcon } from 'src/components/icons/icons'

import { formatHoldLeft } from './checkout.format'
import { HoldBar } from './CheckoutView.styles'

// "Kurt držíme ještě 14:32" (XC-12; "Kurty držíme…" for several, G38): what is left of the hold, 0:00 once it ran out
// (G15).
export const HoldCountdown = ({ left, courts }: { left: number; courts: number }) => (
  <HoldBar role="timer">
    <ClockIcon />
    <span>
      <Trans
        i18nKey="checkout.hold"
        count={courts}
        values={{ time: formatHoldLeft(left) }}
        components={{ time: <time /> }}
      />
    </span>
  </HoldBar>
)
