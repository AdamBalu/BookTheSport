import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CUSTOMERS_ROUTE } from 'src/app/routes'
import { BROWSER_TIME_ZONE, useInstantText } from 'src/common/useInstantText'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { DataTable, TableFrame, WrapCell } from 'src/components/DataTable.styles'
import { ArrowRightIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { HiddenText } from 'src/components/visuallyHidden'
import { SUPPORT_REQUEST_TTL_MS } from 'src/utils/supportGrant'

import { TwoLines } from './CentresView.styles'

import type { PlatformSupportRequestDto } from 'src/api/model'

const TONE = {
  active: 'done',
  pending: 'pending',
  expired: 'neutral',
  declined: 'neutral',
  revoked: 'neutral',
} as const

const Outcome = ({ request }: { request: PlatformSupportRequestDto }) => {
  const { t } = useTranslation()
  const when = useInstantText(BROWSER_TIME_ZONE)
  const lapsed = request.state === 'expired' && request.validUntil === null
  const caption =
    request.state === 'active' && request.validUntil
      ? t('platform.supportRequests.validUntil', { when: when(request.validUntil, { absolute: true }) })
      : request.state === 'pending'
        ? t('platform.supportRequests.lapses', {
            when: when(new Date(Date.parse(request.requestedAt) + SUPPORT_REQUEST_TTL_MS).toISOString()),
          })
        : null
  return (
    <TwoLines>
      <span>
        <StatusBadge tone={TONE[request.state]}>
          {t(`platform.supportRequests.state.${lapsed ? 'lapsed' : request.state}`)}
        </StatusBadge>
      </span>
      {caption && (
        <Typography variant="caption" component="p">
          {caption}
        </Typography>
      )}
    </TwoLines>
  )
}

// G-S2 Moje žádosti: the caller's requests, newest first, with their state; an active grant opens the centre's
// customers on its own host, where support signs in again (G-S3).
export const SupportRequestsTable = ({ requests }: { requests: PlatformSupportRequestDto[] }) => {
  const { t } = useTranslation()
  const when = useInstantText(BROWSER_TIME_ZONE)
  return (
    <TableFrame>
      <DataTable aria-label={t('platform.supportRequests.title')}>
        <thead>
          <tr>
            <th scope="col">{t('platform.supportRequests.column.centre')}</th>
            <th scope="col">{t('platform.supportRequests.column.reason')}</th>
            <th scope="col">{t('platform.supportRequests.column.requested')}</th>
            <th scope="col">{t('platform.supportRequests.column.state')}</th>
            <th scope="col">
              <HiddenText>{t('platform.supportRequests.column.actions')}</HiddenText>
            </th>
          </tr>
        </thead>
        <tbody>
          {requests.map((request) => (
            <tr key={request.id}>
              <td>
                <Typography variant="subtitle1">{request.centre.name}</Typography>
                <Typography variant="caption" component="p">
                  {new URL(request.centreUrl).hostname}
                </Typography>
              </td>
              <WrapCell>{request.reason}</WrapCell>
              <td className="tnum">{when(request.requestedAt, { start: true })}</td>
              <td>
                <Outcome request={request} />
              </td>
              <td>
                {request.state === 'active' && (
                  <SecondaryButton
                    size="small"
                    href={new URL(CUSTOMERS_ROUTE, request.centreUrl).href}
                    startIcon={<ArrowRightIcon />}
                  >
                    {t('platform.supportRequests.open')}
                  </SecondaryButton>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </TableFrame>
  )
}
