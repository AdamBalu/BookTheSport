import { styled } from '@mui/material/styles'

import { Button } from './Button'

// Mockup .btn.secondary on the canvas: the paper fill with the control's edge, the accent tint on hover (a page header's
// second action beside the filled one).
export const PaperButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.paper,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.control,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, boxShadow: theme.vars.palette.shadow.control },
}))

// The same on the phone's canvas; inside a desktop card (mockup .card .btn.secondary) the canvas fill.
export const CardPaperButton = styled(PaperButton)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { backgroundColor: theme.vars.palette.background.default },
})) as typeof Button

// Inside a card at every width (mockup .card .btn.secondary): the canvas fill, so it reads on the white surface.
export const OnCardButton = styled(PaperButton)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
})) as typeof Button
