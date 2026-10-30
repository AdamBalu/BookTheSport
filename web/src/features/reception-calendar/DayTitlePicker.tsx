import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { AppDateCalendar } from 'src/components/date/AppDateCalendar'
import { PopoverCalendar } from 'src/components/date/AvailabilityDatePicker.styles'
import { isoDate } from 'src/components/date/dateFormat'
import { type Dayjs, dayjs } from 'src/components/date/dayjs'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

type DayTitlePickerProps = { title: string; date: string; onChange: (date: string) => void }

const noDecoration = () => ({})

// G-R7: the date title opens the staff date picker: no booking horizon, past days are ordinary days (reception looks
// back), today ringed; a pick, Esc or a click outside closes it.
export const DayTitlePicker = ({ title, date, onChange }: DayTitlePickerProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<Dayjs>(dayjs(date))
  const close = () => {
    setAnchorEl(null)
  }
  const pick = (day: Dayjs) => {
    if (sheet) {
      setPending(day)
      return
    }
    onChange(isoDate(day))
    close()
  }
  const calendar = (
    <AppDateCalendar
      value={sheet ? pending : dayjs(date)}
      onChange={pick}
      decorate={noDecoration}
      timezone={timezone}
    />
  )
  return (
    <>
      <SurfaceTrigger
        aria-haspopup="dialog"
        aria-label={t('receptionCalendar.pickDay', { date: title })}
        expanded={anchorEl !== null}
        text={
          <Typography variant="h2" component="span">
            {title}
          </Typography>
        }
        onClick={(event: MouseEvent<HTMLElement>) => {
          setPending(dayjs(date))
          setAnchorEl(event.currentTarget)
        }}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={title}
        footer={
          sheet && (
            <Button
              fullWidth
              onClick={() => {
                onChange(isoDate(pending))
                close()
              }}
            >
              {t('components.date.apply')}
            </Button>
          )
        }
      >
        {sheet ? calendar : <PopoverCalendar>{calendar}</PopoverCalendar>}
      </ResponsiveSurface>
    </>
  )
}
