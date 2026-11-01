import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { Split } from 'src/components/SplitList.styles'
import { StackCard } from 'src/components/StackCard'

const { space } = mockupTokens
const LIST_ROWS = 6
// The right column's cards: courts, booking length, pick modes, add-ons (their rough heights in list rows).
const CARD_ROWS = [3, 4, 3, 2]

// The page's shape while the catalogue loads: title row, the sports list and the selected sport's cards.
export const ResourcesSkeleton = () => {
  const { t } = useTranslation()
  return (
    <SectionColumn role="status" aria-busy="true" aria-label={t('common.loading')}>
      <PageHeader>
        <TitleBlock>
          <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * 1.5} />
          <Skeleton variant="text" width="20%" />
        </TitleBlock>
      </PageHeader>
      <Split>
        <Skeleton variant="rounded" height={space.listItemHeight * LIST_ROWS} />
        <SectionColumn>
          {CARD_ROWS.map((rows, card) => (
            <StackCard key={card}>
              <Skeleton variant="text" width="35%" />
              <Skeleton variant="rounded" height={space.listItemHeight * rows} />
            </StackCard>
          ))}
        </SectionColumn>
      </Split>
    </SectionColumn>
  )
}
