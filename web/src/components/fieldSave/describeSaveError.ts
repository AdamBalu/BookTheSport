import { errorMessageKey, isTransientError } from 'src/utils/apiError'

import { RefusedValue } from './refusedValue'

import type { FieldSaveError } from './fieldSave'
import type { TFunction } from 'i18next'

// The X of a failed save: a network or server failure is tried again; what the client or the api refused returns to its
// field with its copy.
export const describeSaveError = (t: TFunction, error: unknown): FieldSaveError => {
  if (error instanceof RefusedValue) return { message: t(error.message), action: 'fix' }
  if (isTransientError(error)) return { message: t('components.fieldSave.failed'), action: 'retry' }
  return { message: t(errorMessageKey(error)), action: 'fix' }
}
