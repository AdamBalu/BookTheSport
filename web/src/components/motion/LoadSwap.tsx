import { createContext, use, useLayoutEffect, useRef, useState } from 'react'
import { styled } from '@mui/material/styles'

import { motion } from 'src/app/motion'

import { useLoaderVisibility } from '../useLoaderVisibility'
import { playEntrance, playFadeIn, playFadeOutCopy } from './entrance'

import type { ReactNode } from 'react'

// No box of its own, so the parent's layout sees the children; hidden is what keeps a skeleton's room before it shows.
const SwapRoot = styled('div', { shouldForwardProp: (prop) => prop !== 'shown' && prop !== 'as' })<{ shown: boolean }>(
  ({ shown }) => ({
    display: 'contents',
    visibility: shown ? undefined : 'hidden',
  }),
)

// True under content that just replaced a skeleton: a nested load then continues with its own at once, with no blank gap
// and no second wait, since the page has been showing a skeleton all along.
const AfterSkeleton = createContext(false)

type LoadSwapProps = {
  loading: boolean
  skeleton: ReactNode
  // Older content to keep on screen while waiting for the new, until the skeleton's delay has passed.
  stale?: boolean
  // Inside a line of text, where a div can't go.
  inline?: boolean
  children: ReactNode
}

// The one way from loading to content (design language §5.3): the skeleton's room stays reserved and blank, the skeleton
// shows only after skeletonDelay and stays at least skeletonMin, then crossfades to the content. A first load that beat
// the skeleton plays the page entrance. Content already there at mount, or a later load that was fast, just shows.
export const LoadSwap = ({ loading, skeleton, stale = false, inline = false, children }: LoadSwapProps) => {
  const root = useRef<HTMLDivElement>(null)
  const firstLoad = useRef(loading)
  const skeletonShown = useRef(false)
  const afterSkeleton = use(AfterSkeleton)
  const [continues] = useState(afterSkeleton && loading)
  const { showLoader, showContent } = useLoaderVisibility(loading, {
    delay: continues ? 0 : motion.skeletonDelay,
    min: continues ? 0 : motion.skeletonMin,
    shown: continues,
    onHide: () => {
      if (root.current) playFadeOutCopy(root.current)
    },
  })

  useLayoutEffect(() => {
    if (!root.current) return
    if (showLoader) {
      skeletonShown.current = true
      if (!continues) playFadeIn(root.current)
    } else if (showContent) {
      if (skeletonShown.current) playFadeIn(root.current)
      else if (firstLoad.current) playEntrance(root.current)
      skeletonShown.current = false
      firstLoad.current = false
    }
  }, [showLoader, showContent, continues])

  const content = showContent || (stale && !showLoader)
  return (
    <SwapRoot as={inline ? 'span' : undefined} ref={root} shown={showLoader || content}>
      {content ? <AfterSkeleton value={skeletonShown.current}>{children}</AfterSkeleton> : skeleton}
    </SwapRoot>
  )
}
