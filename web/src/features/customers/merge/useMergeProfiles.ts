import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerBookingsGetAllQueryKey,
  getCustomerCardGetQueryKey,
  getCustomerDuplicatesGetAllQueryKey,
  getCustomerListGetAllQueryKey,
  getCustomerSearchFindQueryKey,
  getMergePreviewQueryKey,
  useMergeMerge,
} from 'src/api/endpoints/customer-desk/customer-desk'
import { motion } from 'src/app/motion'
import { errorMessageKey } from 'src/utils/apiError'

import type { ProfileSideDto } from 'src/api/model'

// The confirm button shows "Sloučeno" for a moment before the dialog closes (mockup data-confirm).
const DONE_MS = motion.enter * 2

const nameOf = (side: ProfileSideDto) => `${side.firstName} ${side.lastName}`

// MergeDialog's confirm (G-M1-done): the merge, the "Sloučeno" beat, then `onMerged` with the survivor and the toast.
// Both profiles' cards and bookings, the search and list rows, the duplicate pairs and every preview are read again:
// the duplicate is gone from all of them and the survivor carries what moved. A refusal stays in the open dialog as
// a toast, with a fresh preview.
export const useMergeProfiles = (onMerged: (survivorId: string) => void) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const merge = useMergeMerge()
  const [done, setDone] = useState(false)

  const profileKeys = (id: string) => [getCustomerCardGetQueryKey(id), getCustomerBookingsGetAllQueryKey(id)]
  const refresh = (survivorId: string, duplicateId: string) => {
    for (const queryKey of [
      ...profileKeys(survivorId),
      ...profileKeys(duplicateId),
      getCustomerSearchFindQueryKey().slice(0, 2),
      getCustomerListGetAllQueryKey().slice(0, 2),
      getCustomerDuplicatesGetAllQueryKey(),
      getMergePreviewQueryKey(survivorId).slice(0, 1),
      getMergePreviewQueryKey(duplicateId).slice(0, 1),
    ])
      void queryClient.invalidateQueries({ queryKey })
  }

  const submit = (survivor: ProfileSideDto, duplicate: ProfileSideDto) => {
    merge.mutate(
      { customerId: survivor.id, data: { duplicateId: duplicate.id } },
      {
        onSuccess: () => {
          setDone(true)
          setTimeout(() => {
            setDone(false)
            // The duplicate's card would now answer CUSTOMER_MERGED; it is dropped, not re-read.
            for (const queryKey of profileKeys(duplicate.id)) queryClient.removeQueries({ queryKey })
            onMerged(survivor.id)
            refresh(survivor.id, duplicate.id)
            enqueueSnackbar(t('customerMerge.done', { duplicate: nameOf(duplicate), survivor: nameOf(survivor) }), {
              variant: 'success',
            })
          }, DONE_MS)
        },
        onError: (error) => {
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          refresh(survivor.id, duplicate.id)
        },
      },
    )
  }

  return { submit, pending: merge.isPending, done }
}
