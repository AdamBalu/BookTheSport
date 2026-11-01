import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@mui/material'

import { HelpIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'

import { HelpButton, HelpLines } from './BookingView.styles'

import type { BookingPickMode } from 'src/api/model'

type PickerHelpProps = {
  mode: BookingPickMode
  // More than one court: the map and adding a court exist.
  mapped: boolean
  // Both modes on: the toggle exists.
  switchable: boolean
  // More than one length offered: "Délka hry" changes something.
  lengths: boolean
}

// What the picker's controls do, in the mode on screen and for the pointer in hand: a finger has no drag, right click
// or keyboard here (useTimelineDrag answers only a mouse).
export const PickerHelp = ({ mode, mapped, switchable, lengths }: PickerHelpProps) => {
  const { t } = useTranslation()
  const touch = useMediaQuery('(pointer: coarse)', { noSsr: true })
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const pointer = touch ? 'touch' : 'mouse'
  const mouse = !touch
  const calendar = [
    t(`booking.help.calendar.${pointer}.pick`),
    t(`booking.help.calendar.${pointer}.adjust`),
    t(`booking.help.calendar.${pointer}.remove`),
    mouse && t('booking.help.calendar.mouse.drag'),
    mapped && t(`booking.help.calendar.${pointer}.more`),
    mapped && t('booking.help.calendar.map'),
    mouse && t('booking.help.calendar.mouse.keys'),
  ]
  const slots = [
    mapped && t(`booking.help.slots.${pointer}.open`),
    t(`booking.help.slots.${pointer}.pick`),
    mapped && t(`booking.help.slots.${pointer}.more`),
    t(`booking.help.slots.${pointer}.move`),
    lengths && t('booking.help.slots.length'),
    mapped && t('booking.help.slots.map'),
    mouse && t('booking.help.slots.mouse.keys'),
  ]
  const lines = [
    ...(mode === 'calendar' ? calendar : slots),
    t('booking.help.days'),
    t('booking.help.oneDay'),
    switchable && t('booking.help.modes'),
  ].filter((line) => line !== false)

  return (
    <>
      <HelpButton
        aria-label={t('booking.help.title')}
        aria-haspopup="dialog"
        aria-expanded={anchorEl !== null}
        onClick={(event: MouseEvent<HTMLElement>) => {
          setAnchorEl(event.currentTarget)
        }}
      >
        <HelpIcon fontSize="small" />
      </HelpButton>
      <ResponsiveSurface
        inset
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={() => {
          setAnchorEl(null)
        }}
        title={t('booking.help.title')}
      >
        <HelpLines>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </HelpLines>
      </ResponsiveSurface>
    </>
  )
}
