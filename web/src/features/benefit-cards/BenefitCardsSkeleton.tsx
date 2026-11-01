import { useTranslation } from 'react-i18next'

import { mockupTokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { ColumnsGrid } from 'src/components/ColumnsGrid'

// The two provider cards at their usual heights.
export const BenefitCardsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ColumnsGrid role="status" aria-busy="true" aria-label={t('common.loading')}>
      {mockupTokens.cardBones.benefit.map((size, card) => (
        <CardBone key={card} size={size} />
      ))}
    </ColumnsGrid>
  )
}
