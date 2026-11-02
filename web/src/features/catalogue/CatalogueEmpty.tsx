import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import { EmptyBlock } from 'src/components/EmptyBlock'
import { CourtIcon } from 'src/components/icons/icons'

import { CatalogueHeader } from './CatalogueHeader'
import { NewActivityDialog } from './NewActivityDialog'

import type { ActivityDto } from 'src/api/model'

// A centre with no sport yet: the page's title, the empty line and "Nový sport".
export const CatalogueEmpty = ({ onCreated }: { onCreated: (created: ActivityDto) => void }) => {
  const { t } = useTranslation()
  const [creating, setCreating] = useState(false)
  return (
    <>
      <CatalogueHeader
        summary={t('catalogue.summaryEmpty')}
        onNew={() => {
          setCreating(true)
        }}
      />
      <Card>
        <EmptyBlock>
          <CourtIcon />
          <Typography variant="subtitle1">{t('catalogue.empty')}</Typography>
        </EmptyBlock>
      </Card>
      <NewActivityDialog
        open={creating}
        onClose={() => {
          setCreating(false)
        }}
        onCreated={onCreated}
      />
    </>
  )
}
