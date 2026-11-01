import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '@mui/material'

import { Button } from 'src/components/Button'
import { ClockIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { formatMinute, parseMinute } from 'src/utils/localTime'

import { AppTimeClock } from './AppTimeClock'
import { ClockSurface, TimeInput } from './TimePickerField.styles'

const MINUTES_PER_DAY = 1440

type TimePickerFieldProps = {
  label: string
  value: number
  onChange: (minute: number) => void
  minutesStep: number
  onSurface?: boolean
}

// A typed time ("7:00", "7.30") lands on the nearest step of the day; anything unreadable keeps the value.
const typedMinute = (text: string, step: number) => {
  const minute = parseMinute(text)
  if (minute === null) return null
  return Math.min(Math.round(minute / step) * step, MINUTES_PER_DAY - step)
}

// A start time (a minute of the day) in a form: typed into the field, or picked on the hour and minute columns the
// clock button opens (a popover under the field, a sheet confirmed with "Použít" on a phone).
export const TimePickerField = ({ label, value, onChange, minutesStep, onSurface = false }: TimePickerFieldProps) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const rootRef = useRef<HTMLDivElement>(null)
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [pending, setPending] = useState(value)

  const commit = () => {
    if (draft === null) return
    const minute = typedMinute(draft, minutesStep)
    if (minute !== null && minute !== value) onChange(minute)
    setDraft(null)
  }
  const close = () => {
    setAnchorEl(null)
  }

  return (
    <>
      <TimeInput
        ref={rootRef}
        onSurface={onSurface}
        value={draft ?? formatMinute(value)}
        autoComplete="off"
        inputProps={{ 'aria-label': label, inputMode: 'numeric' }}
        onChange={(event) => {
          setDraft(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
        endAdornment={
          <IconButton
            aria-label={t('components.time.open', { label })}
            aria-haspopup="dialog"
            aria-expanded={anchorEl !== null}
            onClick={() => {
              setPending(value)
              setAnchorEl(rootRef.current)
            }}
          >
            <ClockIcon />
          </IconButton>
        }
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={label}
        footer={
          sheet && (
            <Button
              fullWidth
              onClick={() => {
                onChange(pending)
                close()
              }}
            >
              {t('components.date.apply')}
            </Button>
          )
        }
      >
        <ClockSurface>
          <AppTimeClock
            value={sheet ? pending : value}
            minutesStep={minutesStep}
            onChange={(minute, finished) => {
              if (sheet) {
                setPending(minute)
                return
              }
              onChange(minute)
              if (finished) close()
            }}
          />
        </ClockSurface>
      </ResponsiveSurface>
    </>
  )
}
