import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { MultiSectionDigitalClock } from '@mui/x-date-pickers/MultiSectionDigitalClock'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { dateLocale, type Dayjs, dayjs } from './dayjs'

const { space } = mockupTokens
const MINUTES_PER_HOUR = 60

// Hours and minutes as two short columns, each option styled like a dropdown option (mockup .pop .opt).
const Clock = styled(MultiSectionDigitalClock)(({ theme }) => ({
  borderBottom: 'none',
  '& .MuiMultiSectionDigitalClockSection-root': {
    flex: '1 1 0',
    maxHeight: space.listboxMaxHeight,
    padding: theme.spacing(1),
    gap: theme.spacing(1),
    display: 'flex',
    flexDirection: 'column',
    '&::after': { display: 'none' },
  },
  '& .MuiMultiSectionDigitalClockSection-item': {
    flexShrink: 0,
    width: 'auto',
    justifyContent: 'center',
    minHeight: tokens.space.minTarget,
    margin: 0,
    fontVariantNumeric: 'tabular-nums',
    '&.Mui-selected, &.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': {
      fontWeight: tokens.type.label.weight,
      color: theme.vars.palette.accentStrong,
      backgroundColor: theme.vars.palette.accentTint,
      boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
    },
  },
}))

const DAY_START = dayjs('2000-01-01')

const toClock = (minute: number) => DAY_START.add(minute, 'minute')
const toMinute = (time: Dayjs) => time.hour() * MINUTES_PER_HOUR + time.minute()

type AppTimeClockProps = {
  value: number
  minutesStep: number
  onChange: (minute: number, finished: boolean) => void
}

// A minute of the day (0–1439) picked on the MUI X multi-section clock in the 24-hour format.
export const AppTimeClock = ({ value, minutesStep, onChange }: AppTimeClockProps) => {
  const { t, i18n } = useTranslation()
  return (
    <LocalizationProvider
      dateAdapter={AdapterDayjs}
      adapterLocale={dateLocale(i18n.language)}
      localeText={{
        hoursClockNumberText: (hours) => t('components.time.hours', { value: hours }),
        minutesClockNumberText: (minutes) => t('components.time.minutes', { value: minutes }),
        selectViewText: (view) => t(`components.time.select.${view === 'minutes' ? 'minutes' : 'hours'}`),
      }}
    >
      <Clock
        value={toClock(value)}
        views={['hours', 'minutes']}
        ampm={false}
        timeSteps={{ minutes: minutesStep }}
        onChange={(time: Dayjs | null, state) => {
          if (time) onChange(toMinute(time), state === 'finish')
        }}
      />
    </LocalizationProvider>
  )
}
