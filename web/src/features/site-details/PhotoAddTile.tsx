import { useTranslation } from 'react-i18next'

import { HiddenFileInput } from 'src/components/form/HiddenFileInput'
import { useFileDrop } from 'src/components/form/useFileDrop'
import { PlusIcon } from 'src/components/icons/icons'

import { AddTile } from './PhotosCard.styles'

const PHOTO_TYPES = 'image/jpeg,image/png,image/webp'

// Mockup "Přidat fotku": pick a file, or drop one from the desktop onto the tile.
export const PhotoAddTile = ({ onFile }: { onFile: (file: File) => void }) => {
  const { t } = useTranslation()
  const { dragging, take, dropProps } = useFileDrop(onFile)
  return (
    <li>
      <AddTile data-dragging={dragging} {...dropProps}>
        <PlusIcon />
        {t('siteDetails.photos.add')}
        <HiddenFileInput
          type="file"
          accept={PHOTO_TYPES}
          onChange={(event) => {
            take(event.target.files)
            event.target.value = ''
          }}
        />
      </AddTile>
    </li>
  )
}
