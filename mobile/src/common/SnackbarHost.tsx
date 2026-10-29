import { useTranslation } from 'react-i18next'
import { Snackbar, useTheme } from 'react-native-paper'

import { useSnackbarStore } from './snackbar.store'

// The single snackbar surface, rendered once in the root layout.
export const SnackbarHost = () => {
  const { t } = useTranslation()
  const theme = useTheme()
  const message = useSnackbarStore((s) => s.message)
  const variant = useSnackbarStore((s) => s.variant)
  const hide = useSnackbarStore((s) => s.hide)
  return (
    <Snackbar
      visible={message !== null}
      onDismiss={hide}
      testID="common.snackbar"
      style={variant === 'error' ? { backgroundColor: theme.colors.error } : undefined}
      action={{ label: t('common.action.dismiss'), onPress: hide, testID: 'common.snackbar.dismissButton' }}
    >
      {message ?? ''}
    </Snackbar>
  )
}
