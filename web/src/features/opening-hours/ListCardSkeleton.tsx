import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'
import { StackCard } from 'src/components/StackCard'

const { space } = mockupTokens

const Rows = styled('div')(({ theme }) => ({
  display: 'grid',
  gridAutoRows: space.listItemHeight,
  '& > *': { margin: theme.spacing(2, 0), height: 'auto' },
}))

// A list card's shape while it loads: the title row and the rows of the list.
export const ListCardSkeleton = ({ rows }: { rows: number }) => {
  const { t } = useTranslation()
  return (
    <StackCard role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="text" width="30%" />
      <Rows>
        {Array.from({ length: rows }, (_, row) => (
          <Skeleton key={row} variant="rounded" />
        ))}
      </Rows>
    </StackCard>
  )
}
