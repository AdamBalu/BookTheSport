import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useInstantText } from 'src/common/useInstantText'
import { DataTable, TableFrame, WrapCell } from 'src/components/DataTable.styles'
import { StatusBadge } from 'src/components/StatusBadge'
import { SUPPORT_REQUEST_TTL_MS } from 'src/utils/supportGrant'

import { granteeName } from './supportAccess.format'
import { CellLines } from './SupportAccessView.styles'

import type { SupportGrantDto } from 'src/api/model'

// Mockup G-S1 Historie: what a past grant ended as. An approved one that ran out "Vypršelo" with its end; a request
// nobody answered "Bez odpovědi" with its lapse; declined and revoked ones by their state.
const Outcome = ({ grant }: { grant: SupportGrantDto }) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const when = useInstantText(timezone)
  const lapsed = grant.state === 'expired' && grant.validUntil === null
  const caption = lapsed
    ? t('supportAccess.history.lapsedAt', {
        when: when(new Date(Date.parse(grant.requestedAt) + SUPPORT_REQUEST_TTL_MS).toISOString(), { absolute: true }),
      })
    : grant.state === 'expired' && grant.validUntil
      ? t('supportAccess.history.validUntil', { when: when(grant.validUntil, { absolute: true }) })
      : null
  return (
    <CellLines>
      <StatusBadge tone="neutral">{t(`supportAccess.state.${lapsed ? 'lapsed' : grant.state}`)}</StatusBadge>
      {caption && (
        <Typography variant="caption" component="p">
          {caption}
        </Typography>
      )}
    </CellLines>
  )
}

export const SupportHistoryTable = ({ grants }: { grants: SupportGrantDto[] }) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const when = useInstantText(timezone)
  return (
    <TableFrame>
      <DataTable aria-label={t('supportAccess.history.label')}>
        <thead>
          <tr>
            <th scope="col">{t('supportAccess.history.column.who')}</th>
            <th scope="col">{t('supportAccess.history.column.reason')}</th>
            <th scope="col">{t('supportAccess.history.column.requested')}</th>
            <th scope="col">{t('supportAccess.history.column.state')}</th>
          </tr>
        </thead>
        <tbody>
          {grants.map((grant) => (
            <tr key={grant.id}>
              <td>
                <Typography variant="subtitle1">{granteeName(grant, t)}</Typography>
                {grant.grantee?.name && (
                  <Typography variant="caption" component="p">
                    {grant.grantee.email}
                  </Typography>
                )}
              </td>
              <WrapCell>{grant.reason}</WrapCell>
              <td className="tnum">{when(grant.requestedAt, { absolute: true })}</td>
              <td>
                <Outcome grant={grant} />
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </TableFrame>
  )
}
