import { Switch } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens
const inset = (space.switchHeight - space.switchKnob) / 2
const travel = space.switchWidth - space.switchKnob - inset * 2
// The switch itself is 28 px tall; the root pads it to a 44 px touch target.
const targetPadding = (tokens.space.minTarget - space.switchHeight) / 2

// Mockup .toggle: a 46 × 28 track that fills with the accent when on.
export const ToggleSwitch = styled(Switch)(({ theme }) => ({
  width: space.switchWidth + targetPadding * 2,
  height: tokens.space.minTarget,
  padding: targetPadding,
  flex: '0 0 auto',
  '& .MuiSwitch-switchBase': {
    padding: targetPadding + inset,
    transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    '&.Mui-checked': {
      transform: `translateX(${px(travel)})`,
      color: theme.vars.palette.background.paper,
      '& + .MuiSwitch-track': { backgroundColor: theme.vars.palette.primary.main, opacity: 1 },
    },
    '&.Mui-focusVisible + .MuiSwitch-track': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
      outlineOffset: px(space.focusRing),
    },
    '&.Mui-disabled + .MuiSwitch-track': { opacity: space.disabledOpacity },
  },
  '& .MuiSwitch-thumb': {
    width: space.switchKnob,
    height: space.switchKnob,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
  },
  '& .MuiSwitch-track': {
    borderRadius: space.switchHeight / 2,
    backgroundColor: theme.vars.palette.divider,
    opacity: 1,
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  },
}))
