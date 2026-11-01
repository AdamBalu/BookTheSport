import { keyframes, styled } from '@mui/material/styles'

import { motion, ms, reducedMotionQuery } from 'src/app/motion'
import { tokens } from 'src/app/tokens'

const { rallyCrossing, dotsWave } = tokens.motion
const reducedMotion = `@media ${reducedMotionQuery}`

// Exact curves, since cubic-bezier with x at thirds is a polynomial in time: the ball's rise and fall are quadratic, and
// the racket's tilt is smoothstep (3t² − 2t³).
const QUAD_OUT = 'cubic-bezier(.333, .667, .667, 1)'
const QUAD_IN = 'cubic-bezier(.333, 0, .667, .333)'
const SMOOTHSTEP = 'cubic-bezier(.333, 0, .667, 1)'

const ballAcross = keyframes`from { transform: translateX(31px); } to { transform: translateX(89px); }`

const ballArc = keyframes`
  0% { transform: translateY(0); animation-timing-function: ${QUAD_OUT}; }
  50% { transform: translateY(-10px); animation-timing-function: ${QUAD_IN}; }
  100% { transform: translateY(0); }
`

const ballSquash = keyframes`
  0% { transform: scale(.7, 1.22); }
  8% { transform: scale(1, 1); }
  92% { transform: scale(1, 1); }
  100% { transform: scale(.7, 1.22); }
`

// One racket over a whole rally, two crossings: it hits at 0 %, following through to 18° by 10 % of its crossing and
// back by 40 %; then, as the ball returns, it waits until 45 % of that crossing and tilts back by 82 %.
const racketSwing = keyframes`
  0% { transform: rotate(0deg); animation-timing-function: ease-out; }
  5% { transform: rotate(18deg); animation-timing-function: ${SMOOTHSTEP}; }
  20% { transform: rotate(0deg); }
  72.5% { transform: rotate(0deg); animation-timing-function: ${SMOOTHSTEP}; }
  91% { transform: rotate(-18deg); animation-timing-function: ease-in; }
  100% { transform: rotate(0deg); }
`

const dotWave = keyframes`
  0%, 60%, 100% { transform: translateY(0); opacity: .45; }
  30% { transform: translateY(-9px); opacity: 1; }
`

const breathe = keyframes`from { opacity: 1; } to { opacity: .35; }`

export const LoaderSvg = styled('svg')({ display: 'block', flexShrink: 0, overflow: 'visible' })

export const RacketSwing = styled('g', { shouldForwardProp: (prop) => prop !== 'answering' })<{ answering?: boolean }>(
  ({ answering = false }) => ({
    transformOrigin: '13px 57px',
    animation: `${racketSwing} ${ms(rallyCrossing * 2)} linear ${answering ? ms(-rallyCrossing) : '0ms'} infinite`,
    [reducedMotion]: { animation: 'none' },
  }),
)

export const BallAcross = styled('g')({
  animation: `${ballAcross} ${ms(rallyCrossing)} linear infinite alternate`,
  [reducedMotion]: { animation: 'none', transform: 'translateX(60px)' },
})

export const BallArc = styled('g')({
  animation: `${ballArc} ${ms(rallyCrossing)} infinite`,
  [reducedMotion]: { animation: 'none', transform: 'translateY(-10px)' },
})

export const Ball = styled('ellipse')({
  fill: 'currentColor',
  animation: `${ballSquash} ${ms(rallyCrossing)} linear infinite`,
  [reducedMotion]: { animation: `${breathe} ${ms(dotsWave)} ${motion.ease} infinite alternate` },
})

export const Dot = styled('circle', { shouldForwardProp: (prop) => prop !== 'step' })<{ step: number }>(({ step }) => ({
  fill: 'currentColor',
  animation: `${dotWave} ${ms(dotsWave)} ease-in-out ${ms((step * dotsWave) / 6)} infinite`,
  [reducedMotion]: { animation: `${breathe} ${ms(dotsWave)} ${motion.ease} infinite alternate` },
}))
