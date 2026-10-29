import { useTranslation } from 'react-i18next'

import { CloseIcon } from 'src/components/icons/icons'

import { OrderBadge, PhotoButton, RemoveButton, Tile } from './PhotosCard.styles'

import type { DragEvent } from 'react'
import type { CentrePhotoDto } from 'src/api/model'

type PhotoTileProps = {
  photo: CentrePhotoDto
  position: number
  count: number
  picked: boolean
  dragging: boolean
  removing: boolean
  onPick: () => void
  onCancelPick: () => void
  onDragStart: () => void
  onDragEnd: () => void
  onDrop: () => void
  onRemove: () => void
}

const allowDrop = (event: DragEvent) => {
  event.preventDefault()
}

// One photo in the grid: drag it, or tap it and then the place it belongs; its position and a remove button on top.
export const PhotoTile = ({
  photo,
  position,
  count,
  picked,
  dragging,
  removing,
  onPick,
  onCancelPick,
  onDragStart,
  onDragEnd,
  onDrop,
  onRemove,
}: PhotoTileProps) => {
  const { t } = useTranslation()
  return (
    <Tile
      draggable
      data-picked={picked}
      data-dragging={dragging}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      onDragOver={allowDrop}
      onDrop={(event) => {
        event.preventDefault()
        onDrop()
      }}
    >
      <PhotoButton
        aria-pressed={picked}
        aria-label={t('siteDetails.photos.photo', { position, count })}
        onClick={onPick}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && picked) onCancelPick()
        }}
      >
        <img src={photo.url} width={photo.width} height={photo.height} alt="" draggable={false} />
      </PhotoButton>
      <OrderBadge aria-hidden>{position}</OrderBadge>
      <RemoveButton aria-label={t('siteDetails.photos.remove', { position })} disabled={removing} onClick={onRemove}>
        <CloseIcon />
      </RemoveButton>
    </Tile>
  )
}
