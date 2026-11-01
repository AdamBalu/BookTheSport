import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { CardBone } from 'src/components/CardBone'
import { SectionColumn } from 'src/components/SectionColumn'

import { Cols, ListBarRow } from './PriceListsView.styles'

const { cardBones, headerBones, space } = mockupTokens

// A list's shape while it loads: the list row, then the header card, the grid, the surcharges and the preview.
export const EditorSkeleton = () => {
  const { t } = useTranslation()
  return (
    <>
      <ListBarRow>
        <Skeleton variant="rounded" width={headerBones.priceBarName} height={space.controlHeight} />
        <Skeleton variant="rounded" width={headerBones.priceBarBadge} height={space.badgeHeight} />
        <Skeleton variant="rounded" width={headerBones.priceBarNew} height={tokens.space.minTarget} />
        <Skeleton variant="circular" width={tokens.space.minTarget} height={tokens.space.minTarget} />
      </ListBarRow>
      <Cols role="status" aria-busy="true" aria-label={t('common.loading')}>
        {[cardBones.priceEditor, cardBones.pricePreview].map((cards, column) => (
          <SectionColumn key={column}>
            {cards.map((size, card) => (
              <CardBone key={card} size={size} />
            ))}
          </SectionColumn>
        ))}
      </Cols>
    </>
  )
}
