import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, hoursEditor } = mockupTokens
// The switch keeps its 44 px touch padding; it overhangs its column so the track starts where the column does.
const switchOverhang = (tokens.space.minTarget - space.switchHeight) / 2

// Mockup .ad-rg: the day, its switch, from, "–", to.
export const Row = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${px(hoursEditor.dayColumn)} ${px(hoursEditor.toggleColumn)} minmax(0, ${px(hoursEditor.timeColumn)}) ${px(hoursEditor.dashColumn)} minmax(0, ${px(hoursEditor.timeColumn)})`,
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& .MuiSwitch-root': { marginLeft: px(-switchOverhang) },
  [theme.breakpoints.down('sm')]: {
    gridTemplateColumns: `minmax(0, 1fr) ${px(hoursEditor.toggleColumn)} minmax(0, ${px(hoursEditor.cellMinWidth)}) ${px(hoursEditor.dashColumn)} minmax(0, ${px(hoursEditor.cellMinWidth)})`,
  },
}))

// Mockup .ad-cell.c: a 44 px time cell on the canvas, centred tabular figures; the accent ring when focused.
export const TimeCell = styled(InputBase)(({ theme }) => ({
  height: space.controlHeight,
  minWidth: 0,
  borderRadius: hoursEditor.cellRadius,
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  paddingInline: theme.spacing(6),
  ...theme.typography.subtitle1,
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}, box-shadow ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '& input': { textAlign: 'center', fontVariantNumeric: 'tabular-nums' },
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-focused': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
  '&.Mui-error': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}` },
  '&.Mui-disabled': { opacity: space.disabledOpacity },
  [theme.breakpoints.up('sm')]: { minWidth: hoursEditor.cellMinWidth },
}))

export const Dash = styled('span')(({ theme }) => ({ color: theme.vars.palette.text.secondary }))
