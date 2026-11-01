import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

// Mockup .btn.secondary on the canvas: the paper fill with the card shadow, the accent tint on hover (a page
// header's second action beside the filled one).
export const PaperButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.paper,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.card,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, boxShadow: theme.vars.palette.shadow.card },
}))

// The same on the phone's canvas; inside a desktop card (mockup .card .btn.secondary) the canvas fill, no shadow.
export const CardPaperButton = styled(PaperButton)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' },
})) as typeof Button

// Inside a card at every width (mockup .card .btn.secondary): the canvas fill, so it reads on the white surface.
export const OnCardButton = styled(PaperButton)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  '&:hover': { boxShadow: 'none' },
})) as typeof Button
