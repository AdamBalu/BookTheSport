import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { CentreText } from 'src/components/CentreText'

// Mockup .dialog: title row and content 20 px apart.
export const DialogBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(12),
}))

export const DialogHeading = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
}))

// On the white dialog the text card takes the canvas fill (mockup .dialog .card).
export const DialogText = styled(CentreText)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
}))
