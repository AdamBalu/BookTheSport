import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { ConfirmLabel } from 'src/components/ConfirmLabel'
import { DownloadIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'

import { useAuditRows } from './auditLog.queries'
import { AuditLogFilters } from './AuditLogFilters'
import { AuditLogRows } from './AuditLogRows'
import { DownloadButton } from './AuditLogView.styles'
import { useAuditDownload } from './useAuditDownload'
import { useAuditFilters } from './useAuditFilters'
import { useReturnScroll } from './useReturnScroll'

// screen-admin-audit-log (ADM-5, G-A1): who did what at the centre, read-only, narrowed by day, person, customer and
// category. Every value comes from the server; the client computes no category. No KPI tiles: the total is the pager's.
export const AuditLogView = () => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const filters = useAuditFilters(timezone)
  const rows = useAuditRows(filters.filter, filters.pageNumber)
  useReturnScroll(filters.visit, rows.data !== undefined)
  const { download, downloading, done } = useAuditDownload(filters.filter)
  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('auditLog.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('auditLog.caption')}
          </Typography>
        </TitleBlock>
        <DownloadButton size="small" startIcon={<DownloadIcon />} loading={downloading} onClick={() => void download()}>
          <ConfirmLabel label={t('auditLog.download.action')} doneLabel={t('auditLog.download.done')} done={done} />
        </DownloadButton>
      </PageHeader>
      <AuditLogFilters filters={filters} />
      <AuditLogRows
        rows={rows}
        pageNumber={filters.pageNumber}
        targetForPage={filters.targetForPage}
        onPage={filters.goToPage}
        filtered={filters.activeCount > 0}
        onClearFilters={filters.clear}
      />
    </PageStack>
  )
}
