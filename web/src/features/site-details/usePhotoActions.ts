import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import {
  getSiteGetQueryKey,
  useSitePhotosCreate,
  useSitePhotosDelete,
  useSitePhotosUpdateOrder,
} from 'src/api/endpoints/site/site'

import { photoErrorKey } from './photos.errors'
import { useSiteRefresh } from './useSiteRefresh'

import type { CentrePhotoDto, SiteAdminDto } from 'src/api/model'

const withSortOrder = (photos: CentrePhotoDto[]) => photos.map((photo, sortOrder) => ({ ...photo, sortOrder }))

// Upload, remove and reorder. Each answer is written into the cached site at once (the refetch only confirms it);
// a new order shows before the api answers and is rolled back if the api refuses it.
export const usePhotoActions = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useSiteRefresh()
  const upload = useSitePhotosCreate()
  const remove = useSitePhotosDelete()
  const order = useSitePhotosUpdateOrder()

  const updatePhotos = (change: (photos: CentrePhotoDto[]) => CentrePhotoDto[]) => {
    queryClient.setQueryData<SiteAdminDto>(
      getSiteGetQueryKey(),
      (site) => site && { ...site, photos: change(site.photos) },
    )
  }
  const onError = (error: unknown) => enqueueSnackbar(t(photoErrorKey(error)), { variant: 'error' })

  const add = (file: File) => {
    upload.mutate(
      { data: { file } },
      {
        onSuccess: (added) => {
          updatePhotos((photos) => [...photos, added])
          enqueueSnackbar(t('siteDetails.photos.added'), { variant: 'success' })
        },
        onError,
        onSettled: refresh,
      },
    )
  }
  const removePhoto = (photo: CentrePhotoDto, onRemoved: () => void) => {
    remove.mutate(
      { photoId: photo.id },
      {
        onSuccess: () => {
          updatePhotos((photos) => photos.filter((kept) => kept.id !== photo.id))
          enqueueSnackbar(t('siteDetails.photos.removed'), { variant: 'success' })
          onRemoved()
        },
        onError,
        onSettled: refresh,
      },
    )
  }
  const reorder = (photos: CentrePhotoDto[]) => {
    void queryClient.cancelQueries({ queryKey: getSiteGetQueryKey() })
    const before = queryClient.getQueryData<SiteAdminDto>(getSiteGetQueryKey())
    updatePhotos(() => withSortOrder(photos))
    order.mutate(
      { data: { photoIds: photos.map((photo) => photo.id) } },
      {
        onError: (error) => {
          if (before) queryClient.setQueryData(getSiteGetQueryKey(), before)
          onError(error)
        },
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
