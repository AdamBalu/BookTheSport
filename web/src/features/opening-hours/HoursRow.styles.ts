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

export const Dash = styled('span')(({ theme }) => ({ color: theme.vars.palette.text.secondary }))
