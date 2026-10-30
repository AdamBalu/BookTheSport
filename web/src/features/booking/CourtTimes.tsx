import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CheckIcon } from 'src/components/icons/icons'
import { capitalize } from 'src/utils/capitalize'
import { formatMinute } from 'src/utils/localTime'

import { CourtHead, CourtName, CourtSection, TimeChip, TimesGrid } from './CourtTimes.styles'

import type { CourtTime } from './courtTimes.model'
import type { SlotResourceDto } from 'src/api/model'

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

// One court of screen-booking-timeslots: its free starts only, always all of them (owner 2026-10-31: hiding times behind
// a tap only slows the customer down); nothing free is one muted line. From 1280 px it flows beside the name.
export const CourtTimes = ({ court, times, chosen, showSurface, limited, beside, step, onTap }: CourtTimesProps) => {
  const { t, i18n } = useTranslation()
  const id = useId()
  const full = times.length === 0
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
      <CourtHead beside={beside}>{name}</CourtHead>
      <TimesGrid role="group" aria-labelledby={id} beside={beside}>
        {times.map(({ start, end }) => (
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
