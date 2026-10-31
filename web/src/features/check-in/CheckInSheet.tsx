import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Grabber, Sheet } from 'src/components/surface/ResponsiveSurface.styles'

import { GrabberArea } from './CheckInView.styles'

import type { ReactNode } from 'react'

type CheckInSheetProps = { open: boolean; onClose: () => void; label?: string; children: ReactNode }

// G-K10: the result as a bottom sheet over the page at phone width; it closes on a drag down, a tap beside it or Esc.
export const CheckInSheet = ({ open, onClose, label, children }: CheckInSheetProps) => {
  const { t } = useTranslation()
  const dragFrom = useRef<number | null>(null)
  return (
    <Modal open={open} onClose={onClose}>
      <Sheet role="dialog" aria-modal="true" aria-label={label ?? t('checkIn.title')} elevation={0}>
        <GrabberArea
          aria-hidden
          onPointerDown={(event) => {
            dragFrom.current = event.clientY
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerUp={(event) => {
            const from = dragFrom.current
            dragFrom.current = null
            if (from !== null && event.clientY - from >= mockupTokens.checkIn.dragToClose) onClose()
          }}
        >
          <Grabber />
        </GrabberArea>
        {children}
      </Sheet>
    </Modal>
  )
}
