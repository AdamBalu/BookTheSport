import { useTranslation } from 'react-i18next'
import { Button, Card, Typography } from '@mui/material'

import { Pager } from 'src/components/DataTable.styles'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, SearchIcon } from 'src/components/icons/icons'
import { CardPaperButton } from 'src/components/PaperButton'
import { StateIcon } from 'src/components/StateIcon'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { distinctRows, type useAuditRows } from './auditLog.queries'
import { AuditLogCards } from './AuditLogCards'
import { AuditLogSkeleton } from './AuditLogSkeleton'
import { AuditLogTable } from './AuditLogTable'

type AuditLogRowsProps = {
  rows: ReturnType<typeof useAuditRows>
  filtered: boolean
  onClearFilters: () => void
  onMorePages: (pages: number) => void
}

// The log's result area (G-A1): the skeleton after 300 ms, the failed load, the empty result with its one action, the
// rows with "7 z 248 záznamů" and "Načíst další".
export const AuditLogRows = ({ rows, filtered, onClearFilters, onMorePages }: AuditLogRowsProps) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const { showLoader } = useLoaderVisibility(rows.isPending)
  if (rows.isError && !rows.data)
    return (
      <Card>
        <EmptyBlock>
          <StateIcon warn>
            <AlertIcon />
          </StateIcon>
          <Typography variant="subtitle1">{t('auditLog.loadError')}</Typography>
          <CardPaperButton
            size="small"
            onClick={() => {
              void rows.refetch()
            }}
          >
            {t('auditLog.retry')}
          </CardPaperButton>
        </EmptyBlock>
      </Card>
    )
  if (!rows.data) return showLoader ? <AuditLogSkeleton /> : null

  const loadedPages = rows.data.pages.length
  const items = distinctRows(rows.data.pages)
  const total = rows.data.pages[0]?.total ?? 0
  if (items.length === 0)
    return (
      <Card>
        <EmptyBlock>
          <SearchIcon />
          <Typography variant="subtitle1">{t(filtered ? 'auditLog.empty.filtered' : 'auditLog.empty.none')}</Typography>
          {filtered && (
            <CardPaperButton size="small" onClick={onClearFilters}>
              {t('auditLog.empty.clear')}
            </CardPaperButton>
          )}
        </EmptyBlock>
      </Card>
    )
  return (
    <>
      {sheet ? <AuditLogCards rows={items} /> : <AuditLogTable rows={items} />}
      <Pager>
        <Typography variant="caption" component="p">
          {t('auditLog.shown', { shown: items.length, count: total })}
        </Typography>
        {rows.hasNextPage && (
          <Button
            variant="text"
            size="small"
            loading={rows.isFetchingNextPage}
            onClick={() => {
              onMorePages(loadedPages + 1)
              void rows.fetchNextPage()
            }}
          >
            {t('auditLog.more')}
          </Button>
        )}
      </Pager>
    </>
  )
}
