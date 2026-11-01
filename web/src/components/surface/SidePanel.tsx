import { Fade, Modal, Slide, useMediaQuery } from '@mui/material'

import { motion, reducedMotionQuery } from 'src/app/motion'

import { Grabber, Sheet } from './ResponsiveSurface.styles'
import { Panel } from './SidePanel.styles'
import { useSheetLayout } from './useSheetLayout'
import { useSurfaceDurations } from './useSurfaceDurations'

import type { ReactNode } from 'react'

const EASING = { enter: motion.ease, exit: motion.ease }

type SidePanelProps = { open: boolean; label: string; onClose: () => void; children: ReactNode }

// The raised panel at the right edge; on a phone the bottom sheet the mockup draws.
export const SidePanel = ({ open, label, onClose, children }: SidePanelProps) => {
  const sheet = useSheetLayout()
  const { exitOnly, backdrop } = useSurfaceDurations()
  const reduced = useMediaQuery(reducedMotionQuery)
  if (sheet)
    return (
      <Modal open={open} onClose={onClose} slotProps={{ backdrop: { transitionDuration: backdrop } }}>
        <Fade in={open} timeout={exitOnly}>
          <Sheet role="dialog" aria-modal="true" aria-label={label} elevation={0}>
            <Grabber />
            {children}
          </Sheet>
        </Fade>
      </Modal>
    )
  return (
    <Panel
      anchor="right"
      open={open}
      onClose={onClose}
      transitionDuration={motion.state}
      slots={reduced ? { transition: Fade } : { transition: Slide }}
      slotProps={{
        backdrop: { invisible: true },
        transition: { appear: true, easing: EASING },
        paper: { role: 'dialog', 'aria-modal': true, 'aria-label': label },
      }}
    >
      {children}
    </Panel>
  )
}
