import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { mockupTokens } from 'src/app/tokens'
import { CloseIcon, CourtIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { revealCourt } from './courtHighlight'
import {
  ClearButton,
  MapBody,
  MapButton,
  Panel,
  PanelActions,
  PanelHead,
  PanelPopper,
  SheetClear,
} from './CourtMap.styles'
import { CourtMapWindow } from './CourtMapWindow'
import { MapScroll } from './CourtPicker.styles'
import { CourtTiles } from './CourtTiles'
import { useCourtHighlight } from './useCourtHighlight'
import { useFloatingMap, useMapOpen } from './useFloatingMap'

import type { CourtPicks } from './useCourtPicks'
import type { BookingActivityDto } from 'src/api/model'

const { courtMap } = mockupTokens

type CourtMapProps = { activity: BookingActivityDto; date: string; picks: CourtPicks }

const STAY_IN_VIEW = [
  { name: 'flip', enabled: false },
  {
    name: 'preventOverflow',
    options: { altAxis: true, tether: false, boundary: 'clippingParents', padding: courtMap.panelEdge },
  },
  { name: 'offset', options: { offset: [0, courtMap.panelEdge / 2] } },
]

// screen-booking-calendar T12, T26, T27: Kalendář's map, a schematic of the activity's courts. Its tiles are the picks
// Časy uses too. They mark their courts in the calendar until toggled off or cleared, whatever closes the map. From 1000 px
// it is the floating window, minimised by default as the courts are already rows; below that a button says while any are
// on and clears them from beside itself, from 600 px the panel leaves the page usable and the pointer previews in both
// directions; on a phone it is a sheet, and closing it brings the last court picked into view.
export const CourtMap = ({ activity, date, picks }: CourtMapProps) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const windowed = useFloatingMap()
  const [windowOpen, setWindowOpen] = useMapOpen('calendar', false)
  const [popupOpen, setOpen] = useState(false)
  const open = windowed ? windowOpen : popupOpen
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const slots = useBookingAvailabilityGetSlots(
    { activityId: activity.id, date, minutes: activity.defaultMinutes },
    { query: { enabled: open || picks.ids.length > 0, placeholderData: keepPreviousData } },
  )
  const courts = slots.data?.resources
  const on = courts ? picks.ids.filter((id) => courts.some((court) => court.id === id)) : picks.ids
  const floating = open && !sheet
  const popup = floating && !windowed
  const style = useCourtHighlight({ active: floating, kept: on, preview: true })

  // After the sheet's own effects in the same commit: they give focus back to the map button, which scrolls to it.
  const lastPicked = useRef<string | null>(null)
  useEffect(() => {
    if (open || lastPicked.current === null) return
    if (sheet) revealCourt(lastPicked.current)
    lastPicked.current = null
  }, [open, sheet])

  useEffect(() => {
    if (!popup) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      anchor?.focus()
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
    }
  }, [popup, anchor])

  const close = () => {
    setOpen(false)
  }
  const toggle = (id: string) => {
    lastPicked.current = on.includes(id) ? null : id
    picks.toggle(id)
  }
  const clearLabel = t('booking.map.clear')

  const body = (
    <MapBody>
      <CourtTiles
        courts={courts}
        count={activity.resourceCount}
        failed={slots.isError}
        onRetry={() => void slots.refetch()}
        picked={on}
        onToggle={toggle}
      />
      <Typography variant="caption" component="p">
        {t('booking.map.note')}
      </Typography>
    </MapBody>
  )
  const clearInSurface = on.length > 0 && <ClearButton onClick={picks.clear}>{clearLabel}</ClearButton>

  if (windowed)
    return (
      <>
        <style ref={style} />
        <CourtMapWindow open={open} onOpenChange={setWindowOpen} count={on.length} onClear={picks.clear}>
          <MapScroll>{body}</MapScroll>
        </CourtMapWindow>
      </>
    )

  return (
    <>
      <style ref={style} />
      <PanelActions>
        <MapButton
          ref={setAnchor}
          startIcon={<CourtIcon />}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {on.length > 0 ? t('booking.map.titleCount', { count: on.length }) : t('booking.map.title')}
        </MapButton>
        {on.length > 0 && (
          <IconButton aria-label={clearLabel} onClick={picks.clear}>
            <CloseIcon />
          </IconButton>
        )}
      </PanelActions>
      {sheet ? (
        <ResponsiveSurface open={open} onClose={close} anchorEl={null} title={t('booking.map.title')}>
          {on.length > 0 && <SheetClear onClick={picks.clear}>{clearLabel}</SheetClear>}
          {body}
        </ResponsiveSurface>
      ) : (
        <PanelPopper
          open={open}
          anchorEl={anchor}
          placement="bottom-end"
          disablePortal
          popperOptions={{ strategy: 'fixed' }}
          modifiers={STAY_IN_VIEW}
        >
          <Panel role="dialog" aria-label={t('booking.map.title')}>
            <PanelHead>
              <Typography variant="h2" component="h2">
                {t('booking.map.title')}
              </Typography>
              <PanelActions>
                {clearInSurface}
                <IconButton aria-label={t('common.action.close')} onClick={close}>
                  <CloseIcon />
                </IconButton>
              </PanelActions>
            </PanelHead>
            {body}
          </Panel>
        </PanelPopper>
      )}
    </>
  )
}
