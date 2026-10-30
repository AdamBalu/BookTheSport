import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ChoiceStack } from 'src/components/form/ChoiceCards.styles'

import { SkeletonCard, SkeletonText } from './RestoreDialog.styles'

const CARDS = 3

// The backup list's shape while it loads: flat cards with the date line, the kind line and the round check.
export const SnapshotsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ChoiceStack aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: CARDS }, (_, card) => (
        <SkeletonCard key={card}>
          <SkeletonText>
            <Skeleton variant="text" width="45%" />
            <Skeleton variant="text" width="30%" />
          </SkeletonText>
          <Skeleton variant="circular" width={mockupTokens.space.check} height={mockupTokens.space.check} />
        </SkeletonCard>
      ))}
    </ChoiceStack>
  )
}
