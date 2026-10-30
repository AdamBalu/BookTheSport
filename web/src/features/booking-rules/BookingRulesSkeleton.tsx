import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { StackCard } from 'src/components/StackCard'

// The cards as the mockup draws them, by their rows: holds, pay later, refunds; fees, repeat cancels.
const LEFT_CARDS = [1, 3, 2]
const RIGHT_CARDS = [5, 3]

const CardSkeleton = ({ rows }: { rows: number }) => (
  <StackCard>
    <Skeleton variant="text" width="45%" />
    {Array.from({ length: rows }, (_, row) => (
      <Skeleton key={row} variant="rounded" height={mockupTokens.space.controlHeight} />
    ))}
  </StackCard>
)

// The rules page's shape while the rules, sports and groups load.
export const BookingRulesSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * 1.5} />
          <Skeleton variant="text" width="25%" />
        </TitleBlock>
      </PageHeader>
      <ColumnsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
        {[LEFT_CARDS, RIGHT_CARDS].map((cards) => (
          <SectionColumn key={cards.join()}>
            {cards.map((rows, index) => (
              <CardSkeleton key={index} rows={rows} />
            ))}
          </SectionColumn>
        ))}
      </ColumnsGrid>
    </>
  )
}
