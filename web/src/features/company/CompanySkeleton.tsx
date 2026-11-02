import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { StackCard } from 'src/components/StackCard'

import { CardColumn } from './CompanyView.styles'

const COLUMNS = [
  [5, 2, 3],
  [3, 2, 4],
]

// The page's two columns of cards, by their rows.
export const CompanySkeleton = () => {
  const { t } = useTranslation()
  const { onlinePayments } = useCentreModules()
  return (
    <ColumnsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
      {(onlinePayments ? COLUMNS : COLUMNS.slice(0, 1)).map((cards, column) => (
        <CardColumn key={column}>
          {cards.map((rows, card) => (
            <StackCard key={card}>
              <Skeleton variant="text" width="45%" />
              {Array.from({ length: rows }, (_row, row) => (
                <Skeleton key={row} variant="rounded" height={mockupTokens.space.controlHeight} />
              ))}
            </StackCard>
          ))}
        </CardColumn>
      ))}
    </ColumnsGrid>
  )
}
