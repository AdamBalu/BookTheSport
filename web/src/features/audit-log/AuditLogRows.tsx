import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { Card, Typography } from '@mui/material'

import { Pager, ResultStack } from 'src/components/DataTable.styles'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, HistoryIcon, SearchIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NumberedPager } from 'src/components/NumberedPager'
import { OnCardButton } from 'src/components/PaperButton'
import { StateIcon } from 'src/components/StateIcon'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { AuditLogCards } from './AuditLogCards'
import { AuditLogSkeleton } from './AuditLogSkeleton'
import { AuditLogTable } from './AuditLogTable'

import type { useAuditRows } from './auditLog.queries'
import type { AuditFilters } from './useAuditFilters'

type AuditLogRowsProps = {
  rows: ReturnType<typeof useAuditRows>
  pageNumber: number
  targetForPage: AuditFilters['targetForPage']
  onPage: (pageNumber: number) => void
  filtered: boolean
  onClearFilters: () => void
}

// The log's result area (G-A1): the failed load, the empty result with its one action, the rows with the pager, and a
// page past the end handing over to the last page.
const AuditLogRowsContent = ({
  rows,
  pageNumber,
  targetForPage,
  onPage,
  filtered,
  onClearFilters,
}: AuditLogRowsProps) => {
  const { t } = useTranslation()
  const top = useRef<HTMLDivElement>(null)
  const sheet = useSheetLayout()
  if (rows.isError && !rows.data)
    return (
      <Card>
        <EmptyBlock>
          <StateIcon warn>
            <AlertIcon />
          </StateIcon>
          <Typography variant="subtitle1">{t('auditLog.loadError')}</Typography>
          <OnCardButton
            loading={rows.isFetching}
            size="small"
            onClick={() => {
              void rows.refetch()
            }}
          >
            {t('auditLog.retry')}
          </OnCardButton>
        </EmptyBlock>
      </Card>
    )
  if (!rows.data) return null

  const { data: items, total, pageCount, pageSize } = rows.data
  if (items.length === 0 && (pageNumber > 0 || rows.data.pageNumber > 0)) {
    if (rows.isPlaceholderData) return <AuditLogSkeleton />
    const { to, state } = targetForPage(Math.max(pageCount - 1, 0))
    return (
      <>
        <Navigate to={to} state={state} replace />
        <AuditLogSkeleton />
      </>
    )
  }
  if (items.length === 0)
    return (
      <Card>
        <EmptyBlock>
          {filtered ? <SearchIcon /> : <HistoryIcon />}
          <Typography variant="subtitle1">{t(filtered ? 'auditLog.empty.filtered' : 'auditLog.empty.none')}</Typography>
          {filtered && (
            <OnCardButton size="small" onClick={onClearFilters}>
              {t('auditLog.empty.clear')}
            </OnCardButton>
          )}
        </EmptyBlock>
      </Card>
    )
  return (
    <ResultStack ref={top}>
      {sheet ? (
        <AuditLogCards rows={items} busy={rows.isFetching} />
      ) : (
        <AuditLogTable rows={items} busy={rows.isFetching} />
      )}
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
        <Pager>
          <Typography variant="caption" component="p">
            {t('auditLog.shown', { shown: items.length, count: total })}
          </Typography>
        </Pager>
      )}
    </ResultStack>
  )
}

export const AuditLogRows = (props: AuditLogRowsProps) => (
  <LoadSwap loading={props.rows.isPending} skeleton={<AuditLogSkeleton />}>
    <AuditLogRowsContent {...props} />
  </LoadSwap>
)
