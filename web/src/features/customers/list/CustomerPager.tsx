import { useTranslation } from 'react-i18next'
import { PaginationItem, Typography } from '@mui/material'

import { Pager } from 'src/components/DataTable.styles'
import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { PageNumbers } from './CustomersListView.styles'

type CustomerPagerProps = {
  pageNumber: number
  pageCount: number
  pageSize: number
  total: number
  onPage: (pageNumber: number) => void
}

// Mockup .pg under the list (G-L1): the range, previous and next, the page numbers with a gap. A phone's 343 px hold
// seven 44 px targets, so it shows the current page alone between the first and the last.
export const CustomerPager = ({ pageNumber, pageCount, pageSize, total, onPage }: CustomerPagerProps) => {
  const { t } = useTranslation()
  const phone = useSheetLayout()
  return (
    <Pager>
      <Typography variant="caption" component="p">
        {t('customersList.range', {
          from: pageNumber * pageSize + 1,
          to: Math.min((pageNumber + 1) * pageSize, total),
          total,
        })}
      </Typography>
      <PageNumbers
        aria-label={t('customersList.pager.label')}
        count={pageCount}
        page={pageNumber + 1}
        siblingCount={phone ? 0 : 1}
        boundaryCount={1}
        onChange={(_, page) => {
          onPage(page - 1)
        }}
        getItemAriaLabel={(type, page) => {
          if (type === 'previous') return t('customersList.pager.previous')
          if (type === 'next') return t('customersList.pager.next')
          return t('customersList.pager.page', { page })
        }}
        renderItem={(item) => (
          <PaginationItem slots={{ previous: ChevronLeftIcon, next: ChevronRightIcon }} {...item} />
        )}
      />
    </Pager>
  )
}
