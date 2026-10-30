import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

// A list card's shape while it loads: the title row and the rows of the list.
export const ListCardSkeleton = ({ rows }: { rows: number }) => {
  const { t } = useTranslation()
  return (
    <StackCard role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="text" width="30%" />
      <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight * rows} />
    </StackCard>
  )
}
