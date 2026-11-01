import { useTranslation } from 'react-i18next'

import { BusyLoader } from 'src/components/BusyLoader'
import { CloseIcon } from 'src/components/icons/icons'
import { useBusyControl } from 'src/components/useBusyControl'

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
  buttonRef: (button: HTMLButtonElement | null) => void
  onPick: () => void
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
  buttonRef,
  onPick,
  onDragStart,
  onDragEnd,
  onDrop,
  onRemove,
}: PhotoTileProps) => {
  const { t } = useTranslation()
  const removal = useBusyControl(removing, onRemove)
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
        ref={buttonRef}
        aria-pressed={picked}
        aria-label={t('siteDetails.photos.photo', { position, count })}
        onClick={onPick}
      >
        <img src={photo.url} width={photo.width} height={photo.height} alt="" draggable={false} />
      </PhotoButton>
      <OrderBadge aria-hidden>{position}</OrderBadge>
      <RemoveButton aria-label={t('siteDetails.photos.remove', { position })} {...removal.busyProps}>
        <CloseIcon />
        {removal.showLoader && <BusyLoader size="buttonSmall" />}
      </RemoveButton>
    </Tile>
  )
}
