import { useTranslation } from 'react-i18next'
import { type SnackbarKey, useSnackbar } from 'notistack'
import { Button } from '@mui/material'

import { ToastClose } from 'src/app/ToastClose'

type ReloadToastActionProps = { id: SnackbarKey; onReload: () => Promise<boolean> }

// The persistent error toast of a save that lost a race (409 CONFLICT): "Načíst znovu" loads the saved rules,
// dropping the edits, and closes it once they are
// loaded; × keeps the edits.
export const ReloadToastAction = ({ id, onReload }: ReloadToastActionProps) => {
  const { t } = useTranslation()
  const { closeSnackbar } = useSnackbar()
  return (
    <>
      <Button
        variant="text"
        size="small"
        onClick={() => {
          void onReload().then((reloaded) => {
            if (reloaded) closeSnackbar(id)
          })
        }}
      >
        {t('common.action.reload')}
      </Button>
      <ToastClose id={id} />
    </>
  )
}
