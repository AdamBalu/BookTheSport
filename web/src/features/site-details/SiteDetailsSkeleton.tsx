import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { StackCard } from 'src/components/StackCard'

import { DetailsGrid } from './SiteDetailsView.styles'

const { space } = mockupTokens
const LEFT_CARDS = [2, 5, 2]
const PHOTO_ROWS = 2
const TEXT_ROWS = 3

// The page's shape while the site loads: title row, the three detail cards, the photo grid and the texts list.
export const SiteDetailsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <SectionColumn role="status" aria-busy="true" aria-label={t('common.loading')}>
      <PageHeader>
        <Skeleton variant="rounded" width={tokens.space.minTarget} height={tokens.space.minTarget} />
        <TitleBlock>
          <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * 1.5} />
          <Skeleton variant="text" width="40%" />
        </TitleBlock>
      </PageHeader>
      <DetailsGrid>
        <SectionColumn>
          {LEFT_CARDS.map((fields, card) => (
            <StackCard key={card}>
              <Skeleton variant="text" width="25%" />
              {Array.from({ length: fields }, (_, field) => (
                <Skeleton key={field} variant="rounded" height={tokens.space.buttonHeight} />
              ))}
            </StackCard>
          ))}
        </SectionColumn>
        <SectionColumn>
          <StackCard>
            <Skeleton variant="text" width="20%" />
            <Skeleton variant="rounded" height={mockupTokens.editor.mapPlaceholderHeight * PHOTO_ROWS} />
          </StackCard>
          <StackCard>
            <Skeleton variant="text" width="20%" />
            <Skeleton variant="rounded" height={space.listItemHeight * TEXT_ROWS} />
          </StackCard>
        </SectionColumn>
      </DetailsGrid>
    </SectionColumn>
  )
}
