import { useTranslation } from 'react-i18next'
import { Button, Card, Skeleton, Typography } from '@mui/material'

import { Pager } from 'src/components/DataTable.styles'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, PlusIcon, SearchIcon } from 'src/components/icons/icons'
import { CardPaperButton } from 'src/components/PaperButton'
import { StateView } from 'src/components/StateView'
import { TableSkeleton } from 'src/components/TableSkeleton'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { errorMessageKey } from 'src/utils/apiError'

import { Table } from './CustomersListView.styles'
import { CustomersTable } from './CustomersTable'

import type { useCustomerRows } from './customersList.queries'
import type { FilterGroup } from './useFilterGroups'

const SKELETON_ROWS = 8
const SKELETON_COLUMNS = 3

type CustomerRowsProps = {
  rows: ReturnType<typeof useCustomerRows>
  query: string | undefined
  group: FilterGroup | undefined
  onClearGroup: () => void
  // Staff only (G-S3): the no-match state's way into a new customer.
  onNewCustomer?: () => void
}

const Lead = () => (
  <>
    <Skeleton variant="text" width="60%" />
    <Skeleton variant="text" width="45%" />
  </>
)

// The list's result area (G-L1): the table skeleton on the first load, the empty filter result with its one action,
// the rows with "Načíst další", and the count for a query.
export const CustomerRows = ({ rows, query, group, onClearGroup, onNewCustomer }: CustomerRowsProps) => {
  const { t } = useTranslation()
  const { showLoader } = useLoaderVisibility(rows.isPending)
  if (rows.isError && !rows.data)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('customersList.loadError')}
        message={t(errorMessageKey(rows.error, 'common.error.retryLater'))}
        action={
          <Button
            onClick={() => {
              void rows.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )
  if (!rows.data)
    return showLoader ? (
      <TableSkeleton rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} lead={<Lead />} table={Table} />
    ) : null

  const items = rows.data.pages.flatMap((page) => page.data)
  const total = rows.data.pages[0]?.total ?? 0
  if (items.length === 0) {
    const line = group
      ? query
        ? t('customersList.empty.groupQuery', { group: group.name, query })
        : t('customersList.empty.group', { group: group.name })
      : query
        ? t('customers.search.none', { query })
        : t('customersList.empty.none')
    return (
      <Card>
        <EmptyBlock>
          <SearchIcon />
          <Typography variant="subtitle1">{line}</Typography>
          {group && (
            <CardPaperButton size="small" onClick={onClearGroup}>
              {t('customersList.empty.clearGroup')}
            </CardPaperButton>
          )}
          {!group && query && onNewCustomer && (
            <CardPaperButton size="small" startIcon={<PlusIcon />} onClick={onNewCustomer}>
              {t('customers.search.newCustomer')}
            </CardPaperButton>
          )}
        </EmptyBlock>
      </Card>
    )
  }
  return (
    <>
      <CustomersTable rows={items} busy={rows.isFetching} />
      {rows.hasNextPage ? (
        <Pager>
          <Typography variant="caption" component="p">
            {t('customersList.shown', { shown: items.length, total })}
          </Typography>
          <Button
            variant="text"
            size="small"
            loading={rows.isFetchingNextPage}
            onClick={() => {
              void rows.fetchNextPage()
            }}
          >
            {t('customersList.more')}
          </Button>
        </Pager>
      ) : (
        query && (
          <Pager>
            <Typography variant="caption" component="p">
              {t('customersList.forQuery', { count: total, query })}
            </Typography>
          </Pager>
        )
      )}
    </>
  )
}
