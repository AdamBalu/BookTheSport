import { motion, reducedMotionQuery } from 'src/app/motion'

const MOST_BLOCKS = 12
const DEEPEST_WALK = 6

const canAnimate = () => !window.matchMedia(reducedMotionQuery).matches

// Only an element that can animate: test DOMs and some SVG children have no animate().
const play = (element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) =>
  'animate' in element ? element.animate(keyframes, options) : null

const LEAVING = 'data-leaving'

const childrenOf = (element: Element): Element[] =>
  [...element.children].flatMap((child) => {
    if (child.hasAttribute(LEAVING)) return []
    return getComputedStyle(child).display === 'contents' ? childrenOf(child) : [child]
  })

// A page's main blocks: down through wrappers of one child, to the first level that holds several. A table moves whole.
const blocksOf = (root: Element) => {
  let blocks = childrenOf(root)
  for (let depth = 0; depth < DEEPEST_WALK; depth += 1) {
    const [only] = blocks
    if (blocks.length !== 1 || !only || only.tagName === 'TABLE') break
    const next = childrenOf(only)
    if (next.length === 0 || next.length > MOST_BLOCKS) break
    blocks = next
  }
  return blocks.length > MOST_BLOCKS ? [root] : blocks
}

const holdsFixedLayer = (block: Element) => block.querySelector('[data-floats]') !== null

// One entrance for a page's content: opacity and a small settle, a step or two apart. WAAPI with no forward fill: when
// it ends nothing remains, so no transform is left to trap a fixed layer or start a stacking context. A block holding a
// fixed layer (data-floats) only fades, because a transform on it would move that layer's frame for the duration.
export const playEntrance = (root: Element) => {
  if (!canAnimate()) return
  blocksOf(root).forEach((block, index) => {
    const rise = holdsFixedLayer(block) ? {} : { transform: `translateY(${String(motion.pageRise)}px)` }
    const rest = holdsFixedLayer(block) ? {} : { transform: 'none' }
    play(
      block,
      [
        { opacity: 0, ...rise },
        { opacity: 1, ...rest },
      ],
      {
        duration: motion.pageEnter,
        delay: Math.min(index, motion.pageStaggerSteps - 1) * motion.pageStagger,
        easing: motion.ease,
        fill: 'backwards',
      },
    )
  })
}

// What replaces a skeleton, or a skeleton itself: only its opacity, with the entrance's timing.
export const playFadeIn = (root: Element) => {
  if (!canAnimate()) return
  for (const block of childrenOf(root)) {
    play(block, [{ opacity: 0 }, { opacity: 1 }], { duration: motion.pageEnter, easing: motion.ease })
  }
}

// The skeleton's half of the crossfade: a copy in its place, out of the flow so it takes no room, fades away over the
// content arriving under it and never catches a tap.
export const playFadeOutCopy = (root: Element) => {
  if (!canAnimate()) return
  for (const block of childrenOf(root)) {
    if (!(block instanceof HTMLElement) || !('animate' in block)) continue
    const copy = block.cloneNode(true) as HTMLElement
    copy.setAttribute(LEAVING, '')
    copy.setAttribute('aria-hidden', 'true')
    copy.removeAttribute('role')
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${String(block.offsetLeft)}px`,
      top: `${String(block.offsetTop)}px`,
      width: `${String(block.offsetWidth)}px`,
      height: `${String(block.offsetHeight)}px`,
      margin: '0',
      pointerEvents: 'none',
    })
    block.parentElement?.append(copy)
    copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motion.pageEnter, easing: motion.ease })
    window.setTimeout(() => {
      copy.remove()
    }, motion.pageEnter)
  }
}
