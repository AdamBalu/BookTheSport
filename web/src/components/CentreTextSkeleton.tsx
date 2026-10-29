import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { TextCard } from './CentreText.styles'

const LINES = 4

// The text card's shape while a centre text loads.
export const CentreTextSkeleton = () => {
  const { t } = useTranslation()
  return (
    <TextCard role="status" aria-busy="true" aria-label={t('common.loading')}>
      {Array.from({ length: LINES }, (_, line) => (
        <Skeleton key={line} variant="text" />
      ))}
    </TextCard>
  )
}
