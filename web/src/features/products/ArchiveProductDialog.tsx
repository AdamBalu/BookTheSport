import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { AppDialog } from 'src/components/AppDialog'
import { errorMessageKey } from 'src/utils/apiError'

type ArchiveDialogProps = {
  open: boolean
  title: string
  text: string
  archived: string
  pending: boolean
  // Rejects with the api's refusal, which the dialog shows as a toast.
  onConfirm: () => Promise<unknown>
  onClose: () => void
  onArchived: () => void
}

// "Archivovat" asks once (G-V4, G-V3): nothing is deleted, and what was sold or used runs its course.
export const ArchiveDialog = ({
  open,
  title,
  text,
  archived,
  pending,
  onConfirm,
  onClose,
  onArchived,
}: ArchiveDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={title}
      danger
      sheetOnPhone
      submitLabel={t('products.archive')}
      submitting={pending}
      closeDisabled={pending}
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm().then(
          () => {
            enqueueSnackbar(archived, { variant: 'success' })
            onClose()
            onArchived()
          },
          (error: unknown) => {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          },
        )
      }}
    >
      <Typography variant="body1">{text}</Typography>
    </AppDialog>
  )
}
