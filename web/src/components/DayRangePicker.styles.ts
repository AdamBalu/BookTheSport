import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { PillChip } from './PillChip.styles'
import { visuallyHidden } from './visuallyHidden'

const { space, type, dayRange } = mockupTokens
const transition = ['background-color', 'color', 'box-shadow']
  .map((property) => `${property} ${String(tokens.motion.state)}ms ${tokens.motion.ease}`)
  .join(', ')

// Mockup .ad-days: the seven squares, the divider and "Svátky" in one row; on a phone "Svátky" wraps under them.
export const DayRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  [theme.breakpoints.down('sm')]: { flexWrap: 'wrap', rowGap: theme.spacing(6) },
}))

// Mockup .ad-day: a 52 px square on the canvas (40 px on a phone, its tap area grown back to 46 px); tinted under a
// range preview, ringed on the hovered end, filled when chosen.
export const DaySquare = styled(ButtonBase)(({ theme }) => ({
  position: 'relative',
  flex: `0 0 ${px(dayRange.day)}`,
  width: dayRange.day,
  height: dayRange.day,
  borderRadius: space.dayRadius,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
  transition,
  // A vertical swipe still scrolls; a sideways one drags a range.
  touchAction: 'pan-y',
  userSelect: 'none',
  '&:hover, &[data-preview="true"]': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
  },
  '&[data-hovered="true"]': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
  '&[aria-pressed="true"], &[aria-pressed="true"]:hover': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
    boxShadow: 'none',
  },
  '&.Mui-focusVisible': {
    boxShadow: `0 0 0 ${px(space.focusRing)} ${theme.vars.palette.background.paper}, 0 0 0 ${px(space.focusRing * 2)} ${theme.vars.palette.primary.main}`,
  },
  // A dialog narrower than the drawn sheet lets the squares give up a pixel or two rather than wrap.
  [theme.breakpoints.down('sm')]: {
    flex: '1 1 0',
    minWidth: 0,
    maxWidth: dayRange.dayPhone,
    width: 'auto',
    height: dayRange.dayPhone,
    borderRadius: dayRange.dayRadiusPhone,
    fontSize: tokens.type.caption.size,
    '&::before': { content: '""', position: 'absolute', inset: -dayRange.touchOverhang },
  },
}))

// Mockup .ad-dsep: a hairline before "Svátky"; on a phone it becomes the line break.
export const DayDivider = styled('span')(({ theme }) => ({
  width: space.hairline,
  height: dayRange.dividerHeight,
  margin: theme.spacing(0, 4),
  backgroundColor: theme.vars.palette.divider,
  [theme.breakpoints.down('sm')]: { flexBasis: '100%', height: 0, margin: 0 },
}))

// Mockup .ad-days .chip.pill: "Svátky" as tall as the squares (a touch target on a phone).
export const HolidayChip = styled(PillChip)(({ theme }) => ({
  height: dayRange.day,
  [theme.breakpoints.down('sm')]: { height: tokens.space.minTarget },
}))

// Mockup .ad-sr: the live region that says what is chosen.
export const LiveRegion = styled('span')(visuallyHidden)
