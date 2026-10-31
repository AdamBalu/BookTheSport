import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Tooltip, Typography } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { FLOAT_REACH, FLOAT_ROOM } from 'src/components/floatingRoom'
import { CourtIcon, MinusIcon } from 'src/components/icons/icons'
import { useElementSize } from 'src/components/useElementSize'

import { ClearButton, MapActions, MapContent, MapFab, MapFloat, MapHead, MapWindow } from './CourtMap.styles'

const { courtMap } = mockupTokens

type CourtMapWindowProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  onClear: () => void
  children: ReactNode
}

// screen-booking-timeslots T21, T26, T28: the court map floating at the bottom right, in both modes. It is no dialog: it
// traps nothing and takes focus only when asked to open or minimise. One surface takes the measured size of what it holds,
// the window or the big button, so one grows into the other. The page reads its size from the root (floatingRoom).
export const CourtMapWindow = ({ open, onOpenChange, count, onClear, children }: CourtMapWindowProps) => {
  const { t } = useTranslation()
  const { width, height, ref } = useElementSize()
  useEffect(() => {
    if (height === 0) return
    const root = document.documentElement.style
    root.setProperty(FLOAT_ROOM, px(height + courtMap.windowEdge + courtMap.windowClear))
    root.setProperty(FLOAT_REACH, px(width + courtMap.windowEdge + courtMap.windowClear))
    return () => {
      root.removeProperty(FLOAT_ROOM)
      root.removeProperty(FLOAT_REACH)
    }
  }, [width, height])

  const moved = useRef(false)
  const takeFocus = useCallback((control: HTMLButtonElement | null) => {
    if (!control || !moved.current) return
    moved.current = false
    control.focus()
  }, [])
  const change = (next: boolean) => {
    moved.current = true
    onOpenChange(next)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) change(false)
  }
  const title = t('booking.map.title')
  const minimise = t('booking.map.minimise')

  return (
    <MapFloat data-open={open} style={height > 0 ? { width, height } : undefined} onKeyDown={onKeyDown}>
      <MapContent ref={ref}>
        {open ? (
          <MapWindow aria-label={title}>
            <MapHead>
              <Typography variant="subtitle1" component="p">
                {title}
              </Typography>
              <MapActions>
                {count > 0 && <ClearButton onClick={onClear}>{t('booking.map.clear')}</ClearButton>}
                <Tooltip title={minimise} placement="top">
                  <IconButton
                    ref={takeFocus}
                    aria-label={minimise}
                    onClick={() => {
                      change(false)
                    }}
                  >
                    <MinusIcon />
                  </IconButton>
                </Tooltip>
              </MapActions>
            </MapHead>
            {children}
          </MapWindow>
        ) : (
          <MapFab
            ref={takeFocus}
            aria-expanded={false}
            onClick={() => {
              change(true)
            }}
          >
            <CourtIcon />
            {count > 0 ? t('booking.map.titleCount', { count }) : title}
          </MapFab>
        )}
      </MapContent>
    </MapFloat>
  )
}
