import { use } from 'react'
import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'
import { PickerDay, type PickerDayProps } from '@mui/x-date-pickers/PickerDay'

import { trackHover } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { formatDayLabel } from './dateFormat'
import { DayDecorationContext } from './dayDecoration'

const { space } = mockupTokens

const Day = styled(PickerDay)(({ theme }) => ({
  width: 'auto',
  height: tokens.space.minTarget,
  margin: 0,
  borderRadius: space.dayRadius,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1.5),
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: 1,
  color: theme.vars.palette.text.primary,
  backgroundColor: 'transparent',
  ...trackHover('background-color'),
  '&:hover, &:focus': { backgroundColor: theme.vars.palette.accentTint },
  '&:focus-visible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing),
  },
  '& .dot': {
    width: space.dayDot,
    height: space.dayDot,
    borderRadius: space.dotRadius,
    backgroundColor: 'transparent',
  },
  '&[data-availability="free"] .dot': { backgroundColor: theme.vars.palette.accentInk },
  '&[data-availability="soldOut"]': { color: theme.vars.palette.text.secondary },
  '&[data-availability="soldOut"] .dot': { backgroundColor: theme.vars.palette.divider },
  '&.MuiPickerDay-today:not(.Mui-selected)': {
    border: 'none',
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.text.primary}`,
  },
  '&.Mui-disabled:not(.Mui-selected)': {
    color: theme.vars.palette.text.secondary,
    opacity: space.pastOpacity,
    '&:hover': { backgroundColor: 'transparent' },
  },
  '&.Mui-selected, &[data-range="start"], &[data-range="end"], &[data-range="single"]': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
    fontWeight: tokens.type.label.weight,
    '& .dot': { backgroundColor: theme.vars.palette.primary.contrastText },
    '&:hover, &:focus': { backgroundColor: theme.vars.palette.primary.main },
  },
  '&[data-range="middle"]': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
    borderRadius: 0,
  },
  '&[data-range="start"]': { borderRadius: `${px(space.dayRadius)} 0 0 ${px(space.dayRadius)}` },
  '&[data-range="end"]': { borderRadius: `0 ${px(space.dayRadius)} ${px(space.dayRadius)} 0` },
  '&.MuiPickerDay-dayOutsideMonth': { color: theme.vars.palette.text.secondary },
  // The band itself is the week's row (AppDateCalendar), so it runs unbroken across the gaps and any faded day.
  '&[data-week-band], &[data-week-band].Mui-selected': {
    backgroundColor: 'transparent',
    color: theme.vars.palette.accentStrong,
    '&:hover, &:focus': { backgroundColor: 'transparent' },
    '&[aria-current="date"]': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.text.primary}` },
    '&.Mui-disabled': { color: theme.vars.palette.text.secondary, opacity: space.pastOpacity },
  },
}))

export const CalendarDay = (props: PickerDayProps) => {
  const { t, i18n } = useTranslation()
  const decorate = use(DayDecorationContext)
  const { day } = props
  const { range, today = props.today, week, weekBand, ...decoration } = decorate(day)
  const selected = weekBand === 'chosen' || props.selected
  const availability = props.disabled ? undefined : decoration.availability
  const label = formatDayLabel(day, i18n.language)
  const ariaLabel = availability
    ? t(availability === 'free' ? 'components.date.dayFree' : 'components.date.daySoldOut', { day: label })
    : label
  if (props.outsideCurrentMonth && !props.showDaysOutsideCurrentMonth) return <Day {...props} />
  return (
    <Day
      {...props}
      selected={selected}
      aria-selected={selected}
      today={today}
      aria-current={today ? 'date' : undefined}
      aria-label={ariaLabel}
      data-availability={availability}
      data-range={range}
      data-week={week}
      data-week-band={weekBand}
    >
      {day.date()}
      {'availability' in decoration && <span className="dot" />}
    </Day>
  )
}
