import { Card } from '@mui/material'
import { keyframes, styled } from '@mui/material/styles'

import { ms, reducedMotionQuery } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Enter } from 'src/components/motion/Enter'
import { Frame } from 'src/components/qr-scan/QrScanner.styles'

import type { Button } from 'src/components/Button'

const { kiosk } = mockupTokens
const SECOND_MS = 1000

// Mockup .tablet.chk-kiosk: the whole screen in the page's colour.
export const Page = styled('main')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
}))

export const Head = styled('header')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: `${px(kiosk.headPaddingY)} ${px(kiosk.headPaddingX)}`,
}))

// Mockup .chk-kbody.
export const Body = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(layout.section),
  padding: `0 ${px(kiosk.bodyPaddingX)} ${px(kiosk.bodyPaddingEnd)}`,
}))

export const ScanFrame = styled(Frame)({ width: kiosk.scanWidth, maxWidth: '100%' })

export const ScanTitle = styled('h1')(({ theme }) => ({
  ...theme.typography.h1,
  margin: 0,
  textAlign: 'center',
}))

// The result's rise keeps the card's width.
export const ResultEnter = styled(Enter)({ width: kiosk.resultWidth, maxWidth: '100%' })

// Mockup .card.empty.chk-kres; `tone` is the success or the warning tint, drawn without the card's shadow.
export const MessageCard = styled(Card, { shouldForwardProp: (prop) => prop !== 'tone' })<{
  tone?: 'success' | 'warning'
}>(({ theme, tone }) => ({
  width: kiosk.resultWidth,
  maxWidth: '100%',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: `${px(kiosk.resultPaddingY)} ${px(kiosk.resultPaddingX)}`,
  textAlign: 'center',
  ...(tone && {
    backgroundColor: tone === 'success' ? theme.vars.palette.successTint : theme.vars.palette.warningTint,
    boxShadow: 'none',
  }),
}))

// Mockup .cu-ok.
export const SuccessMark = styled('span')(({ theme }) => ({
  width: kiosk.okMark,
  height: kiosk.okMark,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: theme.vars.palette.successTint,
  color: theme.vars.palette.accentStrong,
  '& svg': { fontSize: kiosk.okIcon },
}))

export const ResultLine = styled('p')(({ theme }) => ({
  ...theme.typography.subtitle1,
  margin: 0,
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .chk-kiosk .btn: every target on the tablet is at least 64 px.
export const KioskButton = styled(SecondaryButton)({ height: kiosk.target, minWidth: kiosk.target }) as typeof Button

export const Countdown = styled('div')(({ theme }) => ({
  width: kiosk.resultWidth,
  maxWidth: '100%',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

const drain = keyframes`from { transform: scaleX(1); } to { transform: scaleX(0); }`

// Mockup .chk-count: the bar empties once over the result's seconds; static under reduced motion, the seconds still count.
export const CountdownBar = styled('div')(({ theme }) => ({
  height: kiosk.countHeight,
  borderRadius: kiosk.countHeight / 2,
  backgroundColor: theme.vars.palette.stripe,
  overflow: 'hidden',
  '& > i': {
    display: 'block',
    height: '100%',
    backgroundColor: theme.vars.palette.primary.main,
    transformOrigin: 'left center',
    animation: `${drain} ${ms(kiosk.resultSeconds * SECOND_MS)} linear forwards`,
    [`@media ${reducedMotionQuery}`]: { animation: 'none' },
  },
}))

export const CountdownText = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  margin: 0,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}))
