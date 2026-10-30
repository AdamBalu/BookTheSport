import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Fade, IconButton, Modal, Popover, Typography } from '@mui/material'

import { CloseIcon } from 'src/components/icons/icons'
import { toastFloor } from 'src/components/toastFloor'
import { useLastNonNull } from 'src/components/useLastNonNull'

import { Grabber, PopoverInset, PopoverPaper, Sheet, SheetHeader } from './ResponsiveSurface.styles'
import { useSheetLayout } from './useSheetLayout'
import { useSurfaceDurations } from './useSurfaceDurations'

import type { ReactNode } from 'react'

type ResponsiveSurfaceProps = {
  open: boolean
  onClose: () => void
  anchorEl: HTMLElement | null
  title: string
  subtitle?: string
  footer?: ReactNode
  matchAnchorWidth?: boolean
  inset?: boolean
  children: ReactNode
}

export const ResponsiveSurface = ({
  open,
  onClose,
  anchorEl,
  title,
  subtitle,
  footer,
  matchAnchorWidth = false,
  inset = false,
  children,
}: ResponsiveSurfaceProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const sheet = useSheetLayout()
  const { exitOnly, backdrop } = useSurfaceDurations()
  // The anchor outlives the close, so the popover keeps its place and width while it fades out.
  const anchor = useLastNonNull(anchorEl)

  if (!sheet) {
    return (
      <Popover
        open={open && anchorEl !== null}
        anchorEl={anchor}
        onClose={onClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slots={{ transition: Fade, paper: PopoverPaper }}
        slotProps={{
          transition: { timeout: exitOnly },
          paper: {
            role: 'dialog',
            'aria-label': title,
            elevation: 0,
            style: matchAnchorWidth && anchor ? { width: anchor.offsetWidth } : undefined,
          },
        }}
      >
        {inset ? <PopoverInset>{children}</PopoverInset> : children}
      </Popover>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      slotProps={{ backdrop: { transitionDuration: backdrop } }}
    >
      <Fade in={open} timeout={exitOnly}>
        <Sheet role="dialog" aria-modal="true" aria-labelledby={titleId} elevation={0}>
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
          {footer && <div ref={toastFloor}>{footer}</div>}
        </Sheet>
      </Fade>
    </Modal>
  )
}
