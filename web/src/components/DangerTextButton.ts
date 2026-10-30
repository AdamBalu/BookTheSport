import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

// Mockup .btn.text in var(--danger): the destructive action of a card or a dialog footer (Smazat, Odstranit).
export const DangerTextButton = styled(Button)(({ theme }) => ({ color: theme.vars.palette.error.main }))
