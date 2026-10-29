import { type CSSObject, keyframes } from '@mui/material/styles'

import { mockupTokens, tokens } from './tokens'

const { motion: m } = tokens

export const ms = (value: number) => `${value.toString()}ms`

export const motion = {
  ease: m.ease,
  enter: m.enter,
  exit: m.exit,
  stagger: m.stagger,
  rise: m.rise,
  surfaceRise: mockupTokens.space.surfaceRise,
  staggerCap: mockupTokens.space.staggerCap,
  state: m.state,
  trackIn: m.trackIn,
  trackOut: m.trackOut,
  press: m.press,
  pressScale: m.pressScale,
  loaderDelay: m.loaderDelay,
  loaderMin: m.loaderMin,
} as const

const reducedMotion = '@media (prefers-reduced-motion: reduce)'

const fade = keyframes`from { opacity: 0; }`
const rise = (distance: number) => keyframes`from { opacity: 0; transform: translateY(${distance.toString()}px); }`

export const enterAnimation = (distance: number, delay = 0): CSSObject => ({
  animation: `${rise(distance)} ${ms(motion.enter)} ${motion.ease} ${ms(delay)} backwards`,
  [reducedMotion]: { animation: `${fade} ${ms(motion.enter / 2)} linear ${ms(delay / 2)} backwards` },
})

// Children rise one after another; from the cap on they enter together with the last staggered one.
export const staggerChildren = (): CSSObject => {
  const steps = Array.from({ length: motion.staggerCap }, (_, index) => index)
  return Object.fromEntries([
    ...steps.map((index) => [
      `& > :nth-child(${(index + 1).toString()})`,
      enterAnimation(motion.rise, index * motion.stagger),
    ]),
    [
      `& > :nth-child(n + ${(motion.staggerCap + 1).toString()})`,
      enterAnimation(motion.rise, (motion.staggerCap - 1) * motion.stagger),
    ],
  ]) as CSSObject
}

export const trackHover = (property: string): CSSObject => ({
  transition: `${property} ${ms(motion.trackOut)} linear`,
  '&:hover': { transitionDuration: ms(motion.trackIn) },
})

export const pressable = (): CSSObject => ({
  transition: `background-color ${ms(motion.state)} ${motion.ease}, color ${ms(motion.state)} ${motion.ease}, transform ${ms(motion.press)} ease`,
  '&:active': { transform: `scale(${motion.pressScale.toString()})` },
  [reducedMotion]: { '&:active': { transform: 'none' } },
})
