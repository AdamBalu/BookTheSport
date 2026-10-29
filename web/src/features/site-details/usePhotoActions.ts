import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import {
  getSiteGetQueryKey,
  useSitePhotosCreate,
  useSitePhotosDelete,
  useSitePhotosUpdateOrder,
} from 'src/api/endpoints/site/site'
import { errorMessageKey } from 'src/utils/apiError'

import { photoErrorKey } from './photos.errors'
import { useSiteRefresh } from './useSiteRefresh'

import type { CentrePhotoDto } from 'src/api/model'

// Upload, remove and reorder; a new order shows at once and the server's answer settles it.
export const usePhotoActions = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useSiteRefresh()
  const upload = useSitePhotosCreate()
  const remove = useSitePhotosDelete()
  const order = useSitePhotosUpdateOrder()

  const add = (file: File) => {
    upload.mutate(
      { data: { file } },
      {
        onSuccess: () => enqueueSnackbar(t('siteDetails.photos.added'), { variant: 'success' }),
        onError: (error) => enqueueSnackbar(t(photoErrorKey(error)), { variant: 'error' }),
        onSettled: refresh,
      },
    )
  }
  const removePhoto = (photo: CentrePhotoDto) => {
    remove.mutate(
      { photoId: photo.id },
      {
        onSuccess: () => enqueueSnackbar(t('siteDetails.photos.removed'), { variant: 'success' }),
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: refresh,
      },
    )
  }
  const reorder = (photos: CentrePhotoDto[]) => {
    void queryClient.cancelQueries({ queryKey: getSiteGetQueryKey() })
    queryClient.setQueryData(
      getSiteGetQueryKey(),
      (site) => site && { ...site, photos: photos.map((photo, sortOrder) => ({ ...photo, sortOrder })) },
    )
    order.mutate(
      { data: { photoIds: photos.map((photo) => photo.id) } },
      {
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: refresh,
      },
    )
  }
  return {
    add,
    remove: removePhoto,
    reorder,
    uploading: upload.isPending,
    removingId: remove.isPending ? remove.variables.photoId : null,
  }
}
