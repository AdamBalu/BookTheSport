import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'

import { EditorSkeleton } from './EditorSkeleton'

const { headerBones } = mockupTokens

// The page's shape while the sports, courts and groups load: its real title, the sport dropdown, the list editor.
export const PriceListsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('priceLists.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('priceLists.caption')}
          </Typography>
        </TitleBlock>
        <Skeleton variant="rounded" width={headerBones.pricePublish} height={tokens.space.minTarget} />
      </PageHeader>
      <Skeleton variant="rounded" width={headerBones.priceSport} height={mockupTokens.space.controlHeight} />
      <EditorSkeleton />
    </>
  )
}
