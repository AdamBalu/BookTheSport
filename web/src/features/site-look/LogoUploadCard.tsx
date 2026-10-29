import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CentreLogo } from 'src/components/CentreLogo'
import { DownloadIcon } from 'src/components/icons/icons'

import { Caption } from './ColoursCard.styles'
import { DropZone, HiddenFileInput } from './LogoUploadCard.styles'
import { RowText, StackCard } from './LookView.styles'

const LOGO_TYPES = 'image/svg+xml,image/png,image/jpeg,image/webp'

type LogoUploadCardProps = { uploading: boolean; onFile: (file: File) => void }

// Mockup "Logo": drop or pick a file; the upload previews at once and goes live with the published look.
export const LogoUploadCard = ({ uploading, onFile }: LogoUploadCardProps) => {
  const { t } = useTranslation()
  const [dragging, setDragging] = useState(false)
  const take = (files: FileList | null) => {
    const file = files?.[0]
    if (file && !uploading) onFile(file)
  }
  return (
    <StackCard>
      <Typography variant="h2">{t('look.logo.title')}</Typography>
      <DropZone
        aria-busy={uploading}
        data-dragging={dragging}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => {
          setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          take(event.dataTransfer.files)
        }}
      >
        <CentreLogo withName={false} />
        <RowText>
          <Typography variant="subtitle1">{t(uploading ? 'look.logo.uploading' : 'look.logo.drop')}</Typography>
          <Caption>{t('look.logo.hint')}</Caption>
        </RowText>
        <DownloadIcon />
        <HiddenFileInput
          type="file"
          accept={LOGO_TYPES}
          disabled={uploading}
          onChange={(event) => {
            take(event.target.files)
            event.target.value = ''
          }}
        />
      </DropZone>
    </StackCard>
  )
}
