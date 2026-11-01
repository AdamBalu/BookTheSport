import { useTranslation } from 'react-i18next'
import { PaginationItem, Typography } from '@mui/material'

import { PageNumbers, Pager } from './DataTable.styles'
import { ChevronLeftIcon, ChevronRightIcon } from './icons/icons'
import { useSheetLayout } from './surface/useSheetLayout'

type NumberedPagerProps = {
  pageNumber: number
  pageCount: number
  pageSize: number
  total: number
  onPage: (pageNumber: number) => void
}

// Mockup .pg under a list (G-L1, G-A1): the range, previous and next, the page numbers with a gap. A phone's 343 px hold
// seven 44 px targets, so it shows the current page alone between the first and the last.
export const NumberedPager = ({ pageNumber, pageCount, pageSize, total, onPage }: NumberedPagerProps) => {
  const { t } = useTranslation()
  const phone = useSheetLayout()
  return (
    <Pager>
      <Typography variant="caption" component="p">
        {t('common.range', {
          from: pageNumber * pageSize + 1,
          to: Math.min((pageNumber + 1) * pageSize, total),
          total,
        })}
      </Typography>
      <PageNumbers
        aria-label={t('common.pager.label')}
        count={pageCount}
        page={pageNumber + 1}
        siblingCount={phone ? 0 : 1}
        boundaryCount={1}
        onChange={(_, page) => {
          onPage(page - 1)
        }}
        getItemAriaLabel={(type, page) => {
          if (type === 'previous') return t('common.pager.previous')
          if (type === 'next') return t('common.pager.next')
          return t('common.pager.page', { page })
        }}
        renderItem={(item) => (
          <PaginationItem slots={{ previous: ChevronLeftIcon, next: ChevronRightIcon }} {...item} />
        )}
      />
    </Pager>
  )
}
