import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { sitePhotosUpdateOrderBodyPhotoIdsMax } from 'src/api/zod/site/site.zod'
import { SectionCard } from 'src/components/SectionCard'
import { moveItem } from 'src/utils/moveItem'

import { PhotoAddTile } from './PhotoAddTile'
import { Announcement, PhotoCount, PhotoGrid, UploadingTile } from './PhotosCard.styles'
import { PhotoTile } from './PhotoTile'
import { usePhotoActions } from './usePhotoActions'

import type { CentrePhotoDto } from 'src/api/model'

// The api caps a centre at 12 photos (PHOTO_LIMIT_REACHED) and an order at the same 12 ids; the contract exposes the
// cap only as the order's maxItems, so the editor reads it from there.
const PHOTO_LIMIT = sitePhotosUpdateOrderBodyPhotoIdsMax

// Mockup "Fotky": the public page's photos in their order, at most 12; add, remove and reorder them.
export const PhotosCard = ({ photos }: { photos: CentrePhotoDto[] }) => {
  const { t } = useTranslation()
  const actions = usePhotoActions()
  const [pickedId, setPickedId] = useState<number | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const photoButtons = useRef(new Map<number, HTMLButtonElement>())
  const addInput = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const ordered = [...photos].sort((a, b) => a.sortOrder - b.sortOrder)
  const full = ordered.length >= PHOTO_LIMIT

  // Escape drops a picked photo wherever focus is (a keyboard user may have tabbed past the grid).
  useEffect(() => {
    if (pickedId === null) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setPickedId(null)
      setAnnouncement('')
    }
    document.addEventListener('keydown', cancel)
    return () => {
      document.removeEventListener('keydown', cancel)
    }
  }, [pickedId])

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
  // Focus goes to the photo that takes the removed one's place, else the add tile, else the card title.
  const remove = (photo: CentrePhotoDto, index: number) => {
    setPickedId(null)
    const next = ordered[index + 1]
    actions.remove(photo, () => {
      const target = (next && photoButtons.current.get(next.id)) ?? addInput.current ?? title.current
      target?.focus()
    })
  }

  return (
    <SectionCard
      title={t('siteDetails.photos.title')}
      titleRef={title}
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
            buttonRef={(button) => {
              if (button) photoButtons.current.set(photo.id, button)
              else photoButtons.current.delete(photo.id)
            }}
            onPick={() => {
              pick(photo, index)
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
              remove(photo, index)
            }}
          />
        ))}
        {actions.uploading && (
          <UploadingTile aria-hidden>
            <Skeleton variant="rounded" animation="wave" />
          </UploadingTile>
        )}
        {!full && <PhotoAddTile uploading={actions.uploading} inputRef={addInput} onFile={actions.add} />}
      </PhotoGrid>
      <Typography variant="caption" component="p">
        {t(full ? 'siteDetails.photos.limitReached' : 'siteDetails.photos.hint', { limit: PHOTO_LIMIT })}
      </Typography>
      <Announcement role="status">{actions.uploading ? t('siteDetails.photos.uploading') : announcement}</Announcement>
    </SectionCard>
  )
}
