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
