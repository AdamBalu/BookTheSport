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
  mark: m.mark,
  markReduced: m.markReduced,
  press: m.press,
  pressScale: m.pressScale,
  loaderDelay: m.loaderDelay,
  loaderMin: m.loaderMin,
  skeletonDelay: m.skeletonDelay,
  skeletonMin: m.skeletonMin,
  pageEnter: m.pageEnter,
  pageRise: m.pageRise,
  pageStagger: m.pageStagger,
  pageStaggerSteps: m.pageStaggerSteps,
} as const

export const reducedMotionQuery = '(prefers-reduced-motion: reduce)'
const reducedMotion = `@media ${reducedMotionQuery}`

const fade = keyframes`from { opacity: 0; }`
const rise = (distance: number) => keyframes`from { opacity: 0; transform: translateY(${distance.toString()}px); }`

export const enterAnimation = (distance: number, delay = 0, duration: number = motion.enter): CSSObject => ({
  animation: `${rise(distance)} ${ms(duration)} ${motion.ease} ${ms(delay)} backwards`,
  [reducedMotion]: { animation: `${fade} ${ms(duration / 2)} linear ${ms(delay / 2)} backwards` },
})

// The step-th item of a sequence rises after the ones before it; from the cap on, together with the last staggered one.
export const staggeredEnter = (step: number): CSSObject =>
  enterAnimation(motion.rise, Math.min(step, motion.staggerCap - 1) * motion.stagger)

// :nth-of-type, not :nth-child, which emotion warns about; staggered children share one tag.
export const staggerChildren = (): CSSObject => {
  const steps = Array.from({ length: motion.staggerCap }, (_, index) => index)
  return Object.fromEntries([
    ...steps.map((index) => [`& > :nth-of-type(${(index + 1).toString()})`, staggeredEnter(index)]),
    [`& > :nth-of-type(n + ${(motion.staggerCap + 1).toString()})`, staggeredEnter(motion.staggerCap)],
  ]) as CSSObject
}

// A surface's content arriving in place: no movement, only its opacity.
export const fadeEnter = (duration: number = motion.state): CSSObject => ({
  animation: `${fade} ${ms(duration)} ${motion.ease} backwards`,
  [reducedMotion]: { animation: `${fade} ${ms(motion.state / 2)} linear backwards` },
})

// What stands in for late content: invisible until the loader's delay has passed (design language §5.3), so an answer
// that comes in time never flashes it.
export const lateEnter = (): CSSObject => ({
  animation: `${fade} ${ms(motion.state)} ${motion.ease} ${ms(motion.loaderDelay)} backwards`,
  [reducedMotion]: { animation: `${fade} ${ms(motion.state / 2)} linear ${ms(motion.loaderDelay)} backwards` },
})

const grow = keyframes`from { grid-template-rows: 0fr; opacity: 0; margin-top: calc(var(--grow-gap) * -1); }`

// A part of a stack that arrives late takes its height smoothly, with the stack's gap; its one child must allow shrinking.
export const growEnter = (gap: string): CSSObject => ({
  '--grow-gap': gap,
  display: 'grid',
  gridTemplateRows: '1fr',
  animation: `${grow} ${ms(motion.state)} ${motion.ease} backwards`,
  '& > *': { minHeight: 0, overflow: 'hidden' },
  [reducedMotion]: { animation: `${fade} ${ms(motion.state / 2)} linear backwards` },
})

// A box that follows its measured size; with reduced motion it simply takes it.
export const sizeMorph = (): CSSObject => ({
  transition: `width ${ms(motion.enter)} ${motion.ease}, height ${ms(motion.enter)} ${motion.ease}`,
  [reducedMotion]: { transition: 'none' },
})

export const trackHover = (property: string): CSSObject => ({
  transition: `${property} ${ms(motion.trackOut)} linear`,
  '&:hover': { transitionDuration: ms(motion.trackIn) },
  [reducedMotion]: {
    transitionDuration: ms(motion.trackOut / 2),
    '&:hover': { transitionDuration: ms(motion.trackIn / 2) },
  },
})

// A highlight the pointer leads from elsewhere: long enough to read as a fade, in both directions, on what isn't hovered.
export const markFade = (property: string): CSSObject => ({
  transitionProperty: property,
  transitionDuration: ms(motion.mark),
  transitionTimingFunction: 'linear',
  [reducedMotion]: { transitionDuration: ms(motion.markReduced) },
})

// Wide fields and dropdown triggers take no press scale (owner, 2026-10-30): on a wide control even 0.985 reads as a
// squash. Only the state colours change, the press shown by the caller's tint.
export const pressableField = (): CSSObject => ({
  transition: `background-color ${ms(motion.state)} ${motion.ease}, color ${ms(motion.state)} ${motion.ease}`,
  [reducedMotion]: {
    transition: `background-color ${ms(motion.state / 2)} ${motion.ease}, color ${ms(motion.state / 2)} ${motion.ease}`,
  },
})

export const pressable = (): CSSObject => ({
  transition: `background-color ${ms(motion.state)} ${motion.ease}, color ${ms(motion.state)} ${motion.ease}, transform ${ms(motion.press)} ease`,
  '&:active': { transform: `scale(${motion.pressScale.toString()})` },
  [reducedMotion]: {
    transition: `background-color ${ms(motion.state / 2)} ${motion.ease}, color ${ms(motion.state / 2)} ${motion.ease}`,
    '&:active': { transform: 'none' },
  },
})
