import { type ReactNode, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { CheckIcon, CloseIcon } from 'src/components/icons/icons'

import { ClearButton, PanelHead } from './CourtMap.styles'
import { CourtMapWindow } from './CourtMapWindow'
import {
  MapScroll,
  MapSurface,
  PickerLayout,
  RowsHost,
  Strip,
  StripClear,
  StripDock,
  StripList,
  StripSentinel,
  StripToggle,
} from './CourtPicker.styles'
import { CourtTiles } from './CourtTiles'
import { useCourtHighlight } from './useCourtHighlight'
import { useFloatingMap, useMapOpen } from './useFloatingMap'
import { useRowAnchor } from './useRowAnchor'
import { useRowsEnter } from './useRowsEnter'
import { useStripShown } from './useStripShown'

import type { CourtPicks } from './useCourtPicks'
import type { BookingResourceRefDto } from 'src/api/model'

type CourtPickerProps = {
  courts: readonly BookingResourceRefDto[] | undefined
  count: number
  failed: boolean
  retrying: boolean
  onRetry: () => void
  picked: readonly string[]
  picks: CourtPicks
  children: ReactNode
}

// screen-booking-timeslots T21-T25: the map in Časy, open by default. From 1000 px a window floating over the page; below
// it the map above the rows, then, once the rows reach the top, one sticky strip of the same toggles over them. A court
// picked here narrows every row to the picked courts. Its state stays out of the rows, which re-render only when the picks
// change.
export const CourtPicker = ({
  courts,
  count,
  failed,
  retrying,
  onRetry,
  picked,
  picks,
  children,
}: CourtPickerProps) => {
  const { t } = useTranslation()
  const sentinel = useRef<HTMLSpanElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const shown = useStripShown(sentinel)
  const floating = useFloatingMap()
  const [open, setOpen] = useMapOpen()
  const style = useCourtHighlight({ active: !floating || open, preview: picked.length === 0 })
  const picksKey = picked.join(' ')
  const holdAnchor = useRowAnchor(host, picksKey)
  // After the anchor's own effect, which still moves the rows.
  const holdContent = useRowsEnter(host, picksKey)
  const holdRows = () => {
    holdAnchor()
    holdContent()
  }
  const title = t('booking.map.title')
  const clearLabel = t('booking.map.clear')
  const toggle = (id: string) => {
    holdRows()
    picks.toggle(id)
  }
  const clear = () => {
    holdRows()
    picks.clear()
  }
  const tiles = (
    <MapScroll>
      <CourtTiles
        courts={courts}
        count={count}
        failed={failed}
        retrying={retrying}
        onRetry={onRetry}
        picked={picked}
        onToggle={toggle}
      />
      <Typography variant="caption" component="p">
        {t('booking.map.noteSlots')}
      </Typography>
    </MapScroll>
  )

  return (
    <PickerLayout>
      <style ref={style} />
      {floating ? (
        <CourtMapWindow open={open} onOpenChange={setOpen} count={picked.length} onClear={clear}>
          {tiles}
        </CourtMapWindow>
      ) : (
        <MapSurface aria-label={title}>
          <PanelHead>
            <Typography variant="subtitle1" component="p">
              {title}
            </Typography>
            {picked.length > 0 && <ClearButton onClick={clear}>{clearLabel}</ClearButton>}
          </PanelHead>
          {tiles}
        </MapSurface>
      )}
      <RowsHost ref={host} data-strip={shown}>
        <StripSentinel ref={sentinel} aria-hidden />
        <StripDock>
          <Strip role="group" aria-label={title} aria-hidden={!shown} inert={!shown} data-shown={shown}>
            <StripList>
              {courts?.map(({ id, name }) => {
                const on = picked.includes(id)
                return (
                  <StripToggle
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      toggle(id)
                    }}
                  >
                    {on && <CheckIcon />}
                    {name}
                  </StripToggle>
                )
              })}
            </StripList>
            {picked.length > 0 && (
              <StripClear>
                <IconButton aria-label={clearLabel} onClick={clear}>
                  <CloseIcon />
                </IconButton>
              </StripClear>
            )}
          </Strip>
        </StripDock>
        {children}
      </RowsHost>
    </PickerLayout>
  )
}
