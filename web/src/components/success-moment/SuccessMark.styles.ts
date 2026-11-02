import { keyframes, styled } from '@mui/material/styles'

import { motion, ms } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { noForward } from 'src/utils/noForward'

const { successMoment: moment } = mockupTokens

const delayed = ([delay, duration]: readonly [number, number]) => `${ms(duration)} ${ms(delay)}`

const fill = keyframes`from { transform: scale(0); }`
const track = keyframes`from { opacity: 0; transform: scale(.82); }`
const draw = keyframes`
  from { stroke-dashoffset: 1; opacity: 0; }
  1% { opacity: 1; }
`
const settle = keyframes`50% { transform: scale(${moment.settleScale.toString()}); }`
const ring = keyframes`
  from { opacity: ${moment.ringFrom.toString()}; transform: scale(1); }
  to { opacity: 0; transform: scale(${moment.ringScale.toString()}); }
`

export const MarkRoot = styled(
  'span',
  noForward('play', 'compact'),
)<{ play: boolean; compact: boolean }>(({ play, compact }) => ({
  position: 'relative',
  display: 'block',
  width: compact ? mockupTokens.space.stateBadge : moment.mark,
  height: compact ? mockupTokens.space.stateBadge : moment.mark,
  marginBottom: compact ? 0 : moment.markGap,
  ...(play && { animation: `${settle} ${delayed(moment.settle)} ${motion.ease}` }),
}))

const disc = { position: 'absolute', inset: 0, borderRadius: '50%' } as const

export const MarkRing = styled('span')(({ theme }) => ({
  ...disc,
  border: `${px(moment.ringWidth)} solid ${theme.vars.palette.primary.main}`,
  opacity: 0,
  animation: `${ring} ${delayed(moment.ring)} ${moment.ringEase}`,
}))

export const MarkTrack = styled('span')(({ theme }) => ({
  ...disc,
  backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.main} ${moment.track.toString()}%, transparent)`,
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
