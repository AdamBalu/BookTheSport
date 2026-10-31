import { Trans } from 'react-i18next'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { ClockIcon } from 'src/components/icons/icons'

const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

// Mockup .cu-hold: on the phone first in its column, on the desktop in the order card.
const HoldBar = styled('p')(({ theme }) => ({
  order: -1,
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(6, layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.warningTint,
  ...theme.typography.subtitle1,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.warning.main },
  '& time': { fontVariantNumeric: 'tabular-nums' },
  [theme.breakpoints.up('md')]: { order: 0 },
}))

// "14:32" for what is left of the hold, rounded up so 0:00 means it is gone.
const formatHoldLeft = (ms: number) => {
  const seconds = Math.ceil(ms / MS_PER_SECOND)
  return `${String(Math.floor(seconds / SECONDS_PER_MINUTE))}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}`
}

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
