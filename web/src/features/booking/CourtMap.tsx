import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton, Skeleton, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import { keepPreviousData } from '@tanstack/react-query'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { mockupTokens } from 'src/app/tokens'
import { CloseIcon, CourtIcon, IndoorIcon, SunIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { capitalize } from 'src/utils/capitalize'

import { COURT_TILE_ATTRIBUTE, courtGroups, courtRule, courtsUnder, revealCourt, tilesRule } from './courtHighlight'
import {
  Group,
  GroupHead,
  MapBody,
  MapButton,
  Panel,
  PanelHead,
  PanelPopper,
  Plan,
  Tile,
  TileName,
  Tiles,
  TileSurface,
} from './CourtMap.styles'
import { DayRetry } from './DayColumn.styles'

import type { BookingActivityDto, BookingResourceRefDto } from 'src/api/model'

const { courtMap } = mockupTokens

type CourtMapProps = { activity: BookingActivityDto; date: string }

const STAY_IN_VIEW = [
  { name: 'flip', enabled: false },
  {
    name: 'preventOverflow',
    options: { altAxis: true, tether: false, boundary: 'clippingParents', padding: courtMap.panelEdge },
  },
  { name: 'offset', options: { offset: [0, courtMap.panelEdge / 2] } },
]

const write = (style: RefObject<HTMLStyleElement | null>, css: string) => {
  if (style.current && style.current.textContent !== css) style.current.textContent = css
}

// screen-booking-timeslots T11-T15: a schematic of the activity's courts with what each is made of, when any says. It
// selects nothing.
// A highlight is one <style> rule, so the hundreds of chips never re-render: from 600 px the panel leaves the page usable
// and follows the pointer in both directions; on a phone the sheet covers the page, so a tap closes it and the court stays
// lit until the next tap anywhere.
export const CourtMap = ({ activity, date }: CourtMapProps) => {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const sheet = useSheetLayout()
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const style = useRef<HTMLStyleElement>(null)
  const slots = useBookingAvailabilityGetSlots(
    { activityId: activity.id, date, minutes: activity.defaultMinutes },
    { query: { enabled: open, placeholderData: keepPreviousData } },
  )
  const colors = useMemo(
    () => ({
      ring: theme.vars.palette.primary.main,
      fill: theme.vars.palette.accentTint,
    }),
    [theme],
  )

  // After the sheet's own effects in the same commit: they give focus back to the map button, which scrolls to it.
  const revealAfterClose = useRef<string | null>(null)
  useEffect(() => {
    if (open || revealAfterClose.current === null) return
    revealCourt(revealAfterClose.current)
    revealAfterClose.current = null
  }, [open])

  const close = useCallback(() => {
    setOpen(false)
    setPinned(null)
    write(style, '')
  }, [])

  const floating = open && !sheet
  useEffect(() => {
    if (!floating) return
    const keep = pinned === null ? '' : courtRule(pinned, colors)
    const onMove = (event: Event) => {
      const { tile, courts } = courtsUnder(event.target)
      write(style, tile === null ? keep + tilesRule(courts, colors) : courtRule(tile, colors))
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      anchor?.focus()
      close()
    }
    document.addEventListener('pointerover', onMove)
    document.addEventListener('focusin', onMove)
    document.addEventListener('keydown', onKey)
    write(style, keep)
    return () => {
      document.removeEventListener('pointerover', onMove)
      document.removeEventListener('focusin', onMove)
      document.removeEventListener('keydown', onKey)
    }
  }, [floating, pinned, anchor, colors, close])

  const tap = (id: string) => {
    if (!sheet) {
      setPinned(pinned === id ? null : id)
      return
    }
    setOpen(false)
    write(style, courtRule(id, colors))
    revealAfterClose.current = id
    // Capture: this tap's own click has passed the capture phase, so the next tap is the first to clear it.
    document.addEventListener(
      'click',
      () => {
        write(style, '')
      },
      { once: true, capture: true },
    )
  }

  const surfaceOf = ({ surface }: BookingResourceRefDto) =>
    surface ? capitalize(t(`catalogue.surface.${surface}`), i18n.language) : t('catalogue.resource.surfaceNone')

  const tile = (court: BookingResourceRefDto) => (
    <Tile
      key={court.id}
      type="button"
      {...{ [COURT_TILE_ATTRIBUTE]: court.id }}
      aria-pressed={pinned === court.id}
      onClick={() => {
        tap(court.id)
      }}
    >
      <Plan surface={court.surface} aria-hidden />
      <TileName>{court.name}</TileName>
      {activity.surfaces.length > 0 && <TileSurface>{surfaceOf(court)}</TileSurface>}
    </Tile>
  )

  const groups = () => {
    if (slots.isError)
      return (
        <DayRetry>
          <Typography variant="caption" component="p">
            {t('booking.map.error')}
          </Typography>
          <Button onClick={() => void slots.refetch()}>{t('common.action.reload')}</Button>
        </DayRetry>
      )
    if (!slots.data)
      return (
        <Tiles>
          {Array.from({ length: activity.resourceCount }, (_, index) => (
            <Skeleton key={index} variant="rounded" height={courtMap.tileMinHeight} />
          ))}
        </Tiles>
      )
    const found = courtGroups(slots.data.resources)
    return found.map(({ key, courts }) => (
      <Group key={key} aria-label={t(`booking.map.${key}`)}>
        {found.length > 1 && (
          <GroupHead>
            {key === 'indoor' ? <IndoorIcon /> : <SunIcon />}
            {t(`booking.map.${key}`)}
          </GroupHead>
        )}
        <Tiles>{courts.map(tile)}</Tiles>
      </Group>
    ))
  }

  const body = (
    <MapBody>
      {groups()}
      <Typography variant="caption" component="p">
        {t('booking.map.note')}
      </Typography>
    </MapBody>
  )

  return (
    <>
      <style ref={style} />
      <MapButton
        ref={setAnchor}
        startIcon={<CourtIcon />}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) close()
          else setOpen(true)
        }}
      >
        {t('booking.map.title')}
      </MapButton>
      {sheet ? (
        <ResponsiveSurface open={open} onClose={close} anchorEl={null} title={t('booking.map.title')}>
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
              <IconButton aria-label={t('common.action.close')} onClick={close}>
                <CloseIcon />
              </IconButton>
            </PanelHead>
            {body}
          </Panel>
        </PanelPopper>
      )}
    </>
  )
}
