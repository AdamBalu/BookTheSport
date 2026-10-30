import { AlertIcon, CheckIcon, InfoIcon } from 'src/components/icons/icons'

import { ThemedToast } from './ThemedToast'

import type { SnackbarProviderProps } from 'notistack'

export const toastConfig = {
  Components: {
    default: ThemedToast,
    success: ThemedToast,
    error: ThemedToast,
    warning: ThemedToast,
    info: ThemedToast,
  },
  iconVariant: { success: <CheckIcon />, error: <AlertIcon />, warning: <AlertIcon />, info: <InfoIcon /> },
} satisfies Partial<SnackbarProviderProps>
