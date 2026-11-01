import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { ListColumn, RowText, Split } from 'src/components/SplitList.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { HiddenText } from 'src/components/visuallyHidden'

const ROWS = [0, 1, 2]

// G-V4 "Loading": the list beside the editor it opens with; on a phone the list alone.
export const ProductsListSkeleton = () => {
  const { t } = useTranslation()
  const phone = useSheetLayout()
  return (
    <Split role="status" aria-busy="true" aria-label={t('products.loading')}>
      <HiddenText>{t('products.loading')}</HiddenText>
      <ListColumn>
        <ListSurface>
          {ROWS.map((row) => (
            <ListRow key={row}>
              <RowText>
                <Skeleton variant="text" width="45%" />
                <Skeleton variant="text" width="65%" />
              </RowText>
              <Skeleton variant="text" width={mockupTokens.products.usesCellWidth / 2} />
            </ListRow>
          ))}
        </ListSurface>
      </ListColumn>
      {!phone && <Skeleton variant="rounded" height={mockupTokens.products.skeletonEditor} />}
    </Split>
  )
}
