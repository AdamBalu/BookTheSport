import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { StackCard } from 'src/components/StackCard'

const CARDS = 2
const ROWS = 6

// The two provider cards as the mockup draws them, by their rows: name, mark and four sports.
export const BenefitCardsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ColumnsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: CARDS }, (_, card) => (
        <StackCard key={card}>
          <Skeleton variant="text" width="45%" />
          {Array.from({ length: ROWS }, (_row, row) => (
            <Skeleton key={row} variant="rounded" height={mockupTokens.space.controlHeight} />
          ))}
        </StackCard>
      ))}
    </ColumnsGrid>
  )
}
