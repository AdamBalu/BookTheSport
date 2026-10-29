import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { sitePhotosUpdateOrderBodyPhotoIdsMax } from 'src/api/zod/site/site.zod'
import { moveItem } from 'src/utils/moveItem'

import { DetailsSection } from './DetailsSection'
import { PhotoAddTile } from './PhotoAddTile'
import { Announcement, PhotoCount, PhotoGrid, UploadingTile } from './PhotosCard.styles'
import { PhotoTile } from './PhotoTile'
import { usePhotoActions } from './usePhotoActions'

import type { CentrePhotoDto } from 'src/api/model'

const PHOTO_LIMIT = sitePhotosUpdateOrderBodyPhotoIdsMax

// Mockup "Fotky": the public page's photos in their order, at most 12; add, remove and reorder them.
export const PhotosCard = ({ photos }: { photos: CentrePhotoDto[] }) => {
  const { t } = useTranslation()
  const actions = usePhotoActions()
  const [pickedId, setPickedId] = useState<number | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const ordered = [...photos].sort((a, b) => a.sortOrder - b.sortOrder)
  const full = ordered.length >= PHOTO_LIMIT

  const move = (photoId: number, to: number) => {
    const from = ordered.findIndex((photo) => photo.id === photoId)
    if (from === -1 || from === to) return
    actions.reorder(moveItem(ordered, from, to))
    setAnnouncement(t('siteDetails.photos.moved', { position: to + 1 }))
  }
  const pick = (photo: CentrePhotoDto, index: number) => {
    if (pickedId === null) {
      setPickedId(photo.id)
      setAnnouncement(t('siteDetails.photos.picked', { position: index + 1 }))
      return
    }
    setPickedId(null)
    if (pickedId === photo.id) setAnnouncement('')
    else move(pickedId, index)
  }

  return (
    <DetailsSection
      title={t('siteDetails.photos.title')}
      aside={
        <PhotoCount variant="caption">
          {t('siteDetails.photos.count', { count: ordered.length, limit: PHOTO_LIMIT })}
        </PhotoCount>
      }
    >
      <PhotoGrid>
        {ordered.map((photo, index) => (
          <PhotoTile
            key={photo.id}
            photo={photo}
            position={index + 1}
            count={ordered.length}
            picked={pickedId === photo.id}
            dragging={dragId === photo.id}
            removing={actions.removingId === photo.id}
            onPick={() => {
              pick(photo, index)
            }}
            onCancelPick={() => {
              setPickedId(null)
              setAnnouncement('')
            }}
            onDragStart={() => {
              setPickedId(null)
              setDragId(photo.id)
            }}
            onDragEnd={() => {
              setDragId(null)
            }}
            onDrop={() => {
              if (dragId !== null) move(dragId, index)
              setDragId(null)
            }}
            onRemove={() => {
              setPickedId(null)
              actions.remove(photo)
            }}
          />
        ))}
        {actions.uploading && (
          <UploadingTile aria-busy="true" aria-label={t('siteDetails.photos.uploading')}>
            <Skeleton variant="rounded" animation="wave" />
          </UploadingTile>
        )}
        {!full && !actions.uploading && <PhotoAddTile onFile={actions.add} />}
      </PhotoGrid>
      <Typography variant="caption" component="p">
        {t(full ? 'siteDetails.photos.limitReached' : 'siteDetails.photos.hint', { limit: PHOTO_LIMIT })}
      </Typography>
      <Announcement role="status">{announcement}</Announcement>
    </DetailsSection>
  )
}
