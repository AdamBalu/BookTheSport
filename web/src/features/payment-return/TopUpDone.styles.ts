import { keyframes, styled } from '@mui/material/styles'

import { enterAnimation, fadeEnter, motion, ms } from 'src/app/motion'
import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { BalanceCard } from 'src/components/credit/BalanceCard.styles'
import { noForward } from 'src/utils/noForward'

const { wallet } = mockupTokens
const { moment } = wallet

const land = keyframes`50% { transform: scale(${wallet.momentLandScale.toString()}); }`
const plus = keyframes`from { opacity: 0; transform: translateY(${wallet.momentPlusRise.toString()}px); }`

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
)<{ play: boolean }>(({ theme, play }) => ({
  display: 'grid',
  // The way back to a booking and the wallet, when both are offered (plan §1).
  gap: theme.spacing(layout.gap),
  ...(play && enterAnimation(motion.surfaceRise, moment.card[0], moment.card[1])),
}))
