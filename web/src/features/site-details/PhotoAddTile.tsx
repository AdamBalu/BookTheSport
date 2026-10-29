import { useTranslation } from 'react-i18next'

import { HiddenFileInput } from 'src/components/form/HiddenFileInput'
import { useFileDrop } from 'src/components/form/useFileDrop'
import { PlusIcon } from 'src/components/icons/icons'

import { AddTile } from './PhotosCard.styles'

import type { Ref } from 'react'

const PHOTO_TYPES = 'image/jpeg,image/png,image/webp'

type PhotoAddTileProps = { uploading: boolean; inputRef: Ref<HTMLInputElement>; onFile: (file: File) => void }

// Mockup "Přidat fotku": pick a file, or drop one from the desktop onto the tile. It stays in place (busy) while a
// photo uploads, so keyboard focus is not lost.
export const PhotoAddTile = ({ uploading, inputRef, onFile }: PhotoAddTileProps) => {
  const { t } = useTranslation()
  const { dragging, take, dropProps } = useFileDrop((file) => {
    if (!uploading) onFile(file)
  })
  return (
    <li>
      <AddTile data-dragging={dragging} aria-busy={uploading} {...dropProps}>
        <PlusIcon />
        {t('siteDetails.photos.add')}
        <HiddenFileInput
          ref={inputRef}
          type="file"
          accept={PHOTO_TYPES}
          aria-disabled={uploading}
          onClick={(event) => {
            if (uploading) event.preventDefault()
          }}
          onChange={(event) => {
            take(event.target.files)
            event.target.value = ''
          }}
        />
      </AddTile>
    </li>
  )
}
