import { useLayoutEffect, useRef } from 'react'
import { Outlet, useLocation } from 'react-router'
import { styled } from '@mui/material/styles'

import { screenOf } from 'src/app/routes'

import { InShellContext } from './inShellContext'
import { playEntrance } from './motion/entrance'

const Contents = styled('div')({ display: 'contents' })

// A shell's routed page: a page-level state or spinner in it fills the rest of the main region, below the bars. Arriving
// at a screen plays the page entrance; what the screen is still loading brings its own (LoadSwap).
export const ShellOutlet = () => {
  const root = useRef<HTMLDivElement>(null)
  const screen = screenOf(useLocation().pathname)
  useLayoutEffect(() => {
    if (root.current) playEntrance(root.current)
  }, [screen])
  return (
    <InShellContext value>
      <Contents ref={root}>
        <Outlet />
      </Contents>
    </InShellContext>
  )
}
