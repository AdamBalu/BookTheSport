import { useTranslation } from 'react-i18next'

import { useSettled } from 'src/components/motion/useSettled'
import { formatMinute } from 'src/utils/localTime'

import { chipFreeFor } from './slotGrid.model'
import { FreeChip, Grid, OffChip } from './SlotGrid.styles'

import type { SlotRowDto } from 'src/api/model'

type SlotGridProps = {
  rows: readonly SlotRowDto[]
  count: number
  selectedStart: number | null
  onPick: (startMinute: number) => void
}

// screen-booking-timeslots: start times, not courts; positions never change (BKG-14), only states do (G6, G32).
export const SlotGrid = ({ rows, count, selectedStart, onPick }: SlotGridProps) => {
  const { t } = useTranslation()
  const settled = useSettled()
  return (
    <Grid role="group" aria-label={t('booking.slots.grid')}>
      {rows.flatMap((row, index) =>
        row.chips.map((chip) => {
          const time = formatMinute(chip.startMinute)
          const end = formatMinute(chip.endMinute)
          const step = settled ? null : index
          if (!chipFreeFor(chip, count))
            return (
              <OffChip key={chip.startMinute} none={chip.state === 'none'} step={step} aria-hidden>
                {time}
              </OffChip>
            )
          return (
            <FreeChip
              key={chip.startMinute}
              step={step}
              aria-pressed={chip.startMinute === selectedStart}
              aria-label={t('booking.slots.chip', { time, end })}
              onClick={() => {
                onPick(chip.startMinute)
              }}
            >
              {time}
              <small>{t('booking.slots.until', { time: end })}</small>
            </FreeChip>
          )
        }),
      )}
    </Grid>
  )
}
