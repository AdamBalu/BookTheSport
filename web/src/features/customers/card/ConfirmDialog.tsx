import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'

type ConfirmDialogProps = {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}

// G-C6 revoke, G-C11 delete: a removal asked once, its consequence in one sentence, the danger confirm.
export const ConfirmDialog = ({ open, title, body, confirmLabel, pending, onConfirm, onClose }: ConfirmDialogProps) => (
  <AppDialog
    open={open}
    onClose={onClose}
    title={title}
    onSubmit={(event) => {
      event.preventDefault()
      onConfirm()
    }}
    submitLabel={confirmLabel}
    submitting={pending}
    closeDisabled={pending}
    width={mockupTokens.customerCard.confirmDialogWidth}
    danger
  >
    <Typography variant="body1">{body}</Typography>
  </AppDialog>
)
