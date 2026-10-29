import { useId } from 'react'
import { Dialog, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

import type { ReactNode, SubmitEventHandler } from 'react'

// Mockup .dialog: the title, the content and the actions 20 px apart (the paper itself is themed).
const Surface = styled('form')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(12),
}))

const Actions = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: theme.spacing(layout.gap),
}))

type AppDialogProps = {
  open: boolean
  onClose: () => void
  title: string
  onSubmit: SubmitEventHandler<HTMLFormElement>
  actions: ReactNode
  children: ReactNode
}

export const AppDialog = ({ open, onClose, title, onSubmit, actions, children }: AppDialogProps) => {
  const titleId = useId()
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby={titleId} fullWidth>
      <Surface noValidate onSubmit={onSubmit}>
        <Typography id={titleId} variant="h2" component="h2">
          {title}
        </Typography>
        {children}
        <Actions>{actions}</Actions>
      </Surface>
    </Dialog>
  )
}
