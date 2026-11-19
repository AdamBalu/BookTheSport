import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { Card, Skeleton, Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { Pager, ResultStack } from 'src/components/DataTable.styles'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, GroupIcon, PlusIcon, SearchIcon, UsersIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NumberedPager } from 'src/components/NumberedPager'
import { OnCardButton } from 'src/components/PaperButton'
import { StateView } from 'src/components/StateView'
import { TableSkeleton } from 'src/components/TableSkeleton'
import { errorMessageKey } from 'src/utils/apiError'

import { Table } from './CustomersListView.styles'
import { CustomersTable } from './CustomersTable'

import type { useCustomerListPlace } from './useCustomerListPlace'
import type { FilterGroup } from './useFilterGroups'
import type { UseQueryResult } from '@tanstack/react-query'
import type { CustomerRowPage, ErrorDto } from 'src/api/model'

const SKELETON_ROWS = 16
const SKELETON_COLUMNS = 3

type CustomerRowsProps = {
  rows: UseQueryResult<CustomerRowPage, ErrorDto>
  pageNumber: number
  targetForPage: ReturnType<typeof useCustomerListPlace>['targetForPage']
  onPage: (pageNumber: number) => void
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
// the rows with the pager, the count for a query, and a page past the end handing over to the last page.
const CustomerRowsContent = ({
  rows,
  pageNumber,
  targetForPage,
  onPage,
  query,
  group,
  onClearGroup,
  onNewCustomer,
}: CustomerRowsProps) => {
  const { t } = useTranslation()
  const top = useRef<HTMLDivElement>(null)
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
            loading={rows.isFetching}
            onClick={() => {
              void rows.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )
  if (!rows.data) return null

  const { data: items, total, pageCount, pageSize } = rows.data
  if (items.length === 0 && (pageNumber > 0 || rows.data.pageNumber > 0)) {
    const skeleton = <TableSkeleton rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} lead={<Lead />} table={Table} />
    if (rows.isPlaceholderData) return skeleton
    const { to, state } = targetForPage(Math.max(pageCount - 1, 0))
    return (
      <>
        <Navigate to={to} state={state} replace />
        {skeleton}
      </>
    )
  }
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
          {query ? <SearchIcon /> : group ? <GroupIcon /> : <UsersIcon />}
          <Typography variant="subtitle1">{line}</Typography>
          {group && (
            <OnCardButton size="small" onClick={onClearGroup}>
              {t('customersList.empty.clearGroup')}
            </OnCardButton>
          )}
          {!group && query && onNewCustomer && (
            <OnCardButton size="small" startIcon={<PlusIcon />} onClick={onNewCustomer}>
              {t('customers.search.newCustomer')}
            </OnCardButton>
          )}
        </EmptyBlock>
      </Card>
    )
  }
  return (
    <ResultStack ref={top}>
      <CustomersTable rows={items} busy={rows.isFetching} />
      {pageCount > 1 ? (
        <NumberedPager
          pageNumber={pageNumber}
          pageCount={pageCount}
          pageSize={pageSize}
          total={total}
          onPage={(next) => {
            onPage(next)
            top.current?.scrollIntoView({ block: 'start' })
          }}
        />
      ) : (
        query && (
          <Pager>
            <Typography variant="caption" component="p">
              {t('customersList.forQuery', { count: total, query })}
            </Typography>
          </Pager>
        )
      )}
    </ResultStack>
  )
}

export const CustomerRows = (props: CustomerRowsProps) => (
  <LoadSwap
    loading={props.rows.isPending}
    skeleton={<TableSkeleton rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} lead={<Lead />} table={Table} />}
  >
    <CustomerRowsContent {...props} />
  </LoadSwap>
)
