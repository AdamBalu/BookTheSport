import { keyframes, styled } from '@mui/material/styles'

import { enterAnimation, fadeEnter, motion, ms } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { BalanceCard } from 'src/components/credit/BalanceCard.styles'

const { wallet } = mockupTokens
const { moment } = wallet

const noForward = (...names: string[]) => ({ shouldForwardProp: (prop: PropertyKey) => !names.includes(String(prop)) })

const delayed = ([delay, duration]: readonly [number, number]) => `${ms(duration)} ${ms(delay)}`

const fill = keyframes`from { transform: scale(0); }`
const track = keyframes`from { opacity: 0; transform: scale(.82); }`
const draw = keyframes`
  from { stroke-dashoffset: 1; opacity: 0; }
  1% { opacity: 1; }
`
const settle = keyframes`50% { transform: scale(${wallet.momentSettleScale.toString()}); }`
const ring = keyframes`
  from { opacity: ${wallet.momentRingFrom.toString()}; transform: scale(1); }
  to { opacity: 0; transform: scale(${wallet.momentRingScale.toString()}); }
`
const land = keyframes`50% { transform: scale(${wallet.momentLandScale.toString()}); }`
const plus = keyframes`from { opacity: 0; transform: translateY(${wallet.momentPlusRise.toString()}px); }`

export const MarkRoot = styled(
  'span',
  noForward('play'),
)<{ play: boolean }>(({ play }) => ({
  position: 'relative',
  display: 'block',
  width: wallet.momentMark,
  height: wallet.momentMark,
  marginBottom: wallet.momentMarkGap,
  ...(play && { animation: `${settle} ${delayed(moment.settle)} ${motion.ease}` }),
}))

const disc = { position: 'absolute', inset: 0, borderRadius: '50%' } as const

export const MarkRing = styled('span')(({ theme }) => ({
  ...disc,
  border: `${px(wallet.momentRingWidth)} solid ${theme.vars.palette.primary.main}`,
  opacity: 0,
  animation: `${ring} ${delayed(moment.ring)} ${moment.ringEase}`,
}))

export const MarkTrack = styled('span')(({ theme }) => ({
  ...disc,
  backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.main} ${wallet.momentTrack.toString()}%, transparent)`,
  animation: `${track} ${ms(moment.fill[1])} ${motion.ease} backwards`,
}))

export const MarkFill = styled(
  'span',
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  ...disc,
  backgroundColor: theme.vars.palette.primary.main,
  ...(play && { animation: `${fill} ${delayed(moment.fill)} ${moment.fillEase} backwards` }),
}))

export const Check = styled(
  'svg',
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  position: 'absolute',
  inset: 0,
  stroke: theme.vars.palette.primary.contrastText,
  strokeWidth: 7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  '& path': {
    strokeDasharray: 1,
    strokeDashoffset: 0,
    ...(play && { animation: `${draw} ${delayed(moment.check)} ${moment.drawEase} backwards` }),
  },
}))

// The balance on the wallet's own card, in the middle of the column.
export const HeroCard = styled(
  BalanceCard,
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  alignItems: 'center',
  textAlign: 'center',
  gap: theme.spacing(3),
  ...(play ? enterAnimation(motion.surfaceRise, moment.card[0], moment.card[1]) : fadeEnter()),
}))

export const HeroFigure = styled(
  'p',
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  margin: 0,
  ...theme.typography.figure,
  fontSize: wallet.heroFigure,
  fontVariantNumeric: 'tabular-nums',
  ...(play && {
    animation: `${land} ${ms(moment.land)} ${motion.ease} ${ms(moment.count[0] + moment.count[1])}`,
  }),
}))

export const HeroPlus = styled(
  'p',
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  margin: 0,
  padding: theme.spacing(1, 5),
  borderRadius: theme.shape.borderRadius,
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.contrastText} ${wallet.plusInk.toString()}%, transparent)`,
  ...(play && { animation: `${plus} ${ms(motion.enter)} ${motion.ease} ${ms(moment.count[0])} backwards` }),
}))

// What was charged: one quiet line.
export const ChargedLine = styled(
  'p',
  noForward('play'),
)<{ play: boolean }>(({ theme, play }) => ({
  margin: 0,
  ...theme.typography.body2,
  color: theme.vars.palette.text.secondary,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
  ...(play ? enterAnimation(motion.rise, moment.count[0]) : fadeEnter()),
}))

// The way back arrives with the card and works from the first frame: opacity asks nothing of a tap.
export const ActionEnter = styled(
  'div',
  noForward('play'),
)<{ play: boolean }>(({ play }) => ({
  display: 'grid',
  ...(play && enterAnimation(motion.surfaceRise, moment.card[0], moment.card[1])),
}))
