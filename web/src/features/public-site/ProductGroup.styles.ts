import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

export const Group = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  '& + &': { marginTop: theme.spacing(layout.gap) },
}))

export const GroupHeading = styled('h3')(({ theme }) => ({
  ...theme.typography.subtitle1,
  margin: 0,
  color: theme.vars.palette.text.secondary,
}))
