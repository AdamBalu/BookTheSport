import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AppDialog } from 'src/components/AppDialog'

type ListActionDialogProps = {
  action: 'delete' | 'archive' | null
  name: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
}

// The ⋯ menu's actions, confirmed (G6): "Smazat koncept" removes the draft, "Archivovat ceník" stops a published list
// for new bookings for good.
export const ListActionDialog = ({ action, name, pending, onConfirm, onClose }: ListActionDialogProps) => {
  const { t } = useTranslation()
  const key = action ?? 'delete'
  return (
    <AppDialog
      open={action !== null}
      onClose={onClose}
      title={t(`priceLists.confirm.${key}.title`, { name })}
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm()
      }}
      submitLabel={t(`priceLists.confirm.${key}.confirm`)}
      submitting={pending}
      closeDisabled={pending}
    >
      <Typography variant="body1">{t(`priceLists.confirm.${key}.body`)}</Typography>
    </AppDialog>
  )
}
