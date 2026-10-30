import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'
import { CheckIcon } from 'src/components/icons/icons'
import { capitalize } from 'src/utils/capitalize'
import { formatMinute } from 'src/utils/localTime'

import { CourtHead, CourtName, CourtSection, MoreTimes, TimeChip, TimesGrid } from './CourtTimes.styles'

import type { CourtTime } from './courtTimes.model'
import type { SlotResourceDto } from 'src/api/model'

const { booking } = mockupTokens

type CourtTimesProps = {
  court: SlotResourceDto
  times: readonly CourtTime[]
  chosen: number | null
  showSurface: boolean
  limited: boolean
  beside: boolean
  step: number | null
  onTap: (start: number) => void
}

// One court of screen-booking-timeslots: its free starts only; nothing free is one muted line. On phones and tablets a
// long list folds to two rows with the chosen time always shown; from 1280 px it flows beside the name, unfolded.
export const CourtTimes = ({ court, times, chosen, showSurface, limited, beside, step, onTap }: CourtTimesProps) => {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const id = useId()
  const tablet = useMediaQuery(theme.breakpoints.up('sm'), { noSsr: true })
  const [open, setOpen] = useState(false)
  const full = times.length === 0
  const columns = tablet ? booking.timeColumnsTablet : booking.timeColumns
  const foldable = !beside && times.length > columns * booking.foldOverRows
  const shown =
    foldable && !open
      ? times.filter(({ start }, index) => index < columns * booking.foldToRows || start === chosen)
      : times
  const name = (
    <CourtName id={id} full={full}>
      {court.name}
      {showSurface && court.surface && (
        <small> · {capitalize(t(`catalogue.surface.${court.surface}`), i18n.language)}</small>
      )}
    </CourtName>
  )

  if (full)
    return (
      <CourtSection aria-labelledby={id} beside={beside} full step={step}>
        <CourtHead beside={beside}>{name}</CourtHead>
        <Typography variant="caption" component="p">
          {t('booking.slots.full')}
        </Typography>
      </CourtSection>
    )

  return (
    <CourtSection aria-labelledby={id} beside={beside} full={false} step={step}>
      <CourtHead beside={beside}>
        {name}
        {foldable && (
          <MoreTimes
            aria-expanded={open}
            onClick={() => {
              setOpen(!open)
            }}
          >
            {open
              ? t('booking.slots.fewerTimes')
              : t('booking.slots.moreTimes', { count: times.length - shown.length })}
          </MoreTimes>
        )}
      </CourtHead>
      <TimesGrid role="group" aria-labelledby={id} beside={beside}>
        {shown.map(({ start, end }) => (
          <TimeChip
            key={start}
            aria-pressed={start === chosen}
            aria-label={t('booking.slots.courtTime', {
              court: court.name,
              time: formatMinute(start),
              end: formatMinute(end),
            })}
            disabled={limited && chosen === null}
            onClick={() => {
              onTap(start)
            }}
          >
            {start === chosen && <CheckIcon />}
            {formatMinute(start)}
          </TimeChip>
        ))}
      </TimesGrid>
    </CourtSection>
  )
}
