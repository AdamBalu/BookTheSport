import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { SectionColumn } from 'src/components/SectionColumn'
import { StackCard } from 'src/components/StackCard'
import { TableSkeleton } from 'src/components/TableSkeleton'

import { Cols, ListBarRow, PriceTable } from './PriceListsView.styles'

const { space } = mockupTokens
const GRID_ROWS = 4
const GROUP_COLUMNS = 4
// The header card's two field rows and its unit row, the preview's fields and figure, in list-row heights.
const HEADER_ROWS = 3
const PREVIEW_ROWS = 4

// A list's shape while it loads: the list row, the header card, the grid, the surcharges and the preview.
export const EditorSkeleton = () => {
  const { t } = useTranslation()
  return (
    <SectionColumn role="status" aria-busy="true" aria-label={t('common.loading')}>
      <ListBarRow>
        <Skeleton variant="rounded" width="40%" height={space.controlHeight} />
      </ListBarRow>
      <Cols>
        <SectionColumn>
          <StackCard>
            <Skeleton variant="rounded" height={space.listItemHeight * HEADER_ROWS} />
          </StackCard>
          <TableSkeleton
            rows={GRID_ROWS}
            columns={GROUP_COLUMNS}
            table={PriceTable}
            lead={<Skeleton variant="text" width="60%" />}
          />
          <StackCard>
            <Skeleton variant="text" width="30%" />
            <Skeleton variant="text" width="80%" />
          </StackCard>
        </SectionColumn>
        <StackCard>
          <Skeleton variant="text" width="40%" />
          <Skeleton variant="rounded" height={space.listItemHeight * PREVIEW_ROWS} />
        </StackCard>
      </Cols>
    </SectionColumn>
  )
}
