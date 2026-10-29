import { Paper } from '@mui/material'
import { PopoverPaper as MuiPopoverPaper } from '@mui/material/Popover'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

export const Sheet = styled(Paper)(({ theme }) => ({
  position: 'fixed',
  insetInline: 0,
  bottom: 0,
  maxHeight: `calc(100% - ${px(tokens.space.minTarget)})`,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(layout.section, layout.card, layout.section + layout.card / 2),
  borderRadius: `${px(tokens.space.radiusContainer)} ${px(tokens.space.radiusContainer)} 0 0`,
  backgroundImage: 'none',
  boxShadow: 'none',
  outline: 'none',
  overflowY: 'auto',
  ...enterAnimation(motion.surfaceRise),
}))

export const Grabber = styled('div')(({ theme }) => ({
  flex: '0 0 auto',
  width: mockupTokens.space.grabberWidth,
  height: mockupTokens.space.grabberHeight,
  borderRadius: mockupTokens.space.grabberRadius,
  backgroundColor: theme.vars.palette.divider,
  margin: `0 auto ${theme.spacing(-3)}`,
}))

export const SheetHeader = styled('div')({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
})

export const PopoverPaper = styled(MuiPopoverPaper)(({ theme }) => ({
  marginTop: theme.spacing(3),
  ...enterAnimation(motion.surfaceRise),
}))
