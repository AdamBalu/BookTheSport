import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { ListColumn, RowText } from 'src/components/SplitList.styles'

const ROWS = [0, 1, 2]

// G-V4 "Loading": the list's rows while it loads.
export const ProductsListSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ListColumn role="status" aria-busy="true" aria-label={t('products.loading')}>
      <Typography variant="caption">{t('products.loading')}</Typography>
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
  )
}
