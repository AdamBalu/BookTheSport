import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Fade, IconButton, Modal, Popover, Typography } from '@mui/material'

import { motion } from 'src/app/motion'
import { CloseIcon } from 'src/components/icons/icons'

import { Grabber, PopoverPaper, Sheet, SheetHeader } from './ResponsiveSurface.styles'
import { useSheetLayout } from './useSheetLayout'

import type { ReactNode } from 'react'

type ResponsiveSurfaceProps = {
  open: boolean
  onClose: () => void
  anchorEl: HTMLElement | null
  title: string
  subtitle?: string
  footer?: ReactNode
  children: ReactNode
}

// Surfaces enter through a CSS animation (reduced-motion aware); the transition only fades them out.
const exitOnly = { enter: 0, exit: motion.exit }

export const ResponsiveSurface = ({
  open,
  onClose,
  anchorEl,
  title,
  subtitle,
  footer,
  children,
}: ResponsiveSurfaceProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const sheet = useSheetLayout()

  if (!sheet) {
    return (
      <Popover
        open={open && anchorEl !== null}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slots={{ transition: Fade, paper: PopoverPaper }}
        slotProps={{
          transition: { timeout: exitOnly },
          paper: { role: 'dialog', 'aria-label': title, elevation: 0 },
        }}
      >
        {children}
      </Popover>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      slotProps={{ backdrop: { transitionDuration: { enter: motion.enter, exit: motion.exit } } }}
    >
      <Fade in={open} timeout={exitOnly}>
        <Sheet role="dialog" aria-labelledby={titleId} elevation={0}>
          <Grabber />
          <SheetHeader>
            <Typography id={titleId} variant="h2" component="h2">
              {title}
            </Typography>
            <IconButton aria-label={t('common.action.close')} onClick={onClose}>
              <CloseIcon />
            </IconButton>
          </SheetHeader>
          {subtitle && <Typography variant="caption">{subtitle}</Typography>}
          {children}
          {footer}
        </Sheet>
      </Fade>
    </Modal>
  )
}
