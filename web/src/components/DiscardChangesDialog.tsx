import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AppDialog } from './AppDialog'

type DiscardChangesDialogProps = { open: boolean; onKeep: () => void; onDiscard: () => void }

// Leaving an editor with unsaved changes asks first ("Zahodit neuložené změny?", the AppDialog composition).
export const DiscardChangesDialog = ({ open, onKeep, onDiscard }: DiscardChangesDialogProps) => {
  const { t } = useTranslation()
  return (
    <AppDialog
      open={open}
      onClose={onKeep}
      title={t('components.discard.title')}
      onSubmit={(event) => {
        event.preventDefault()
        onDiscard()
      }}
      submitLabel={t('components.discard.confirm')}
      submitting={false}
    >
      <Typography variant="body1">{t('components.discard.body')}</Typography>
    </AppDialog>
  )
}
