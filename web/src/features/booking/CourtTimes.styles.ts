import { ButtonBase } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { pressable, staggeredEnter, trackHover } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { booking, calendar, space } = mockupTokens

const WIDE = `@media (min-width: ${px(calendar.wideFrom)})`

const courtGrid = (theme: Theme) => ({
  display: 'grid',
  gridTemplateColumns: `${px(booking.courtColumn)} minmax(0, 1fr)`,
  gap: theme.spacing(booking.courtColumnGap / 2),
})

// Mockup .ct-list: the courts in order, a section apart.
export const CourtList = styled('div', { shouldForwardProp: (prop) => prop !== 'beside' })<{ beside: boolean }>(
  ({ theme, beside }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing((beside ? booking.courtGapDesktop : layout.section * 2) / 2),
    minWidth: 0,
  }),
)

// Mockup .ct-court: the name over its times; from 1280 px beside them. A court with nothing free is one line.
export const CourtSection = styled('section', {
  shouldForwardProp: (prop) => prop !== 'beside' && prop !== 'full' && prop !== 'step',
})<{ beside: boolean; full: boolean; step: number | null }>(({ theme, beside, full, step }) => ({
  minWidth: 0,
  ...(beside
    ? { ...courtGrid(theme), alignItems: full ? 'center' : 'start' }
    : {
        display: 'flex',
        flexDirection: full ? 'row' : 'column',
        justifyContent: full ? 'space-between' : undefined,
        gap: theme.spacing(booking.timeGap / 2),
      }),
  ...(step !== null && staggeredEnter(step)),
}))

export const CourtHead = styled('div', { shouldForwardProp: (prop) => prop !== 'beside' })<{ beside: boolean }>(
  ({ theme, beside }) => ({
    display: 'flex',
    minWidth: 0,
    gap: theme.spacing(layout.gap / 2),
    ...(beside
      ? {
          minHeight: tokens.space.minTarget,
          [WIDE]: { minHeight: booking.timeHeightWide },
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'center',
        }
      : { alignItems: 'center', justifyContent: 'space-between' }),
  }),
)

export const CourtName = styled('h2', { shouldForwardProp: (prop) => prop !== 'full' })<{ full: boolean }>(
  ({ theme, full }) => ({
    margin: 0,
    minWidth: 0,
    overflowWrap: 'anywhere',
    ...theme.typography.subtitle1,
    ...(full && { fontWeight: booking.fullCourtWeight, color: theme.vars.palette.text.secondary }),
    '& small': { ...theme.typography.caption, color: theme.vars.palette.text.secondary },
  }),
)

// Mockup .ct-more: a 44 px target that keeps the name's line height.
export const MoreTimes = styled(ButtonBase)(({ theme }) => ({
  flex: 'none',
  height: tokens.space.minTarget,
  margin: theme.spacing(-5, -4),
  padding: theme.spacing(0, 4),
  borderRadius: space.optionRadius,
  whiteSpace: 'nowrap',
  ...theme.typography.caption,
  fontWeight: tokens.type.label.weight,
  color: theme.vars.palette.accentInk,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
}))

// Mockup .ct-times: five chips a row on a phone, ten on a tablet; from 1280 px as many as fit beside the name.
export const TimesGrid = styled('div', { shouldForwardProp: (prop) => prop !== 'beside' })<{ beside: boolean }>(
  ({ theme, beside }) => ({
    display: 'grid',
    gap: theme.spacing((beside ? booking.timeGapDesktop : booking.timeGap) / 2),
    ...(beside
      ? {
          gridTemplateColumns: `repeat(auto-fill, minmax(max(${px(booking.timeMinDesktop)}, ${booking.timeShare}), 1fr))`,
          [WIDE]: {
            gridTemplateColumns: `repeat(auto-fill, minmax(max(${px(booking.timeMinWide)}, ${booking.timeShare}), 1fr))`,
          },
        }
      : {
          gridTemplateColumns: `repeat(${String(booking.timeColumns)}, minmax(0, 1fr))`,
          [theme.breakpoints.up('sm')]: {
            gridTemplateColumns: `repeat(${String(booking.timeColumnsTablet)}, minmax(0, 1fr))`,
          },
        }),
  }),
)

// Mockup .ct-chip: a free start, its check and the accent when chosen, as in the calendar; faded at the court limit.
export const TimeChip = styled(ButtonBase)(({ theme }) => ({
  height: tokens.space.minTarget,
  minWidth: 0,
  gap: theme.spacing(1),
  borderRadius: booking.timeRadius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  fontSize: mockupTokens.type.segment.size,
  fontWeight: mockupTokens.type.segment.weight,
  fontVariantNumeric: 'tabular-nums',
  color: theme.vars.palette.text.primary,
  ...pressable(),
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { flex: 'none', fontSize: booking.timeCheck },
  '&[aria-pressed="true"], &[aria-pressed="true"]:hover': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
  },
  '&.Mui-disabled': { opacity: space.disabledOpacity },
  [WIDE]: {
    height: booking.timeHeightWide,
    fontSize: booking.timeSizeWide,
    '& svg': { fontSize: booking.timeCheckWide },
  },
  ...focusRing(theme),
}))
