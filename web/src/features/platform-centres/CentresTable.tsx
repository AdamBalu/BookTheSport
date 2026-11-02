import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { DataTable, TableFrame } from 'src/components/DataTable.styles'
import { usePageSettled } from 'src/components/motion/useSettled'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { centreMeta, centreModulesOff } from './centre.format'
import { CentreRowMenu } from './CentreRowMenu'
import { CentreStatusAction } from './CentreStatusAction'
import { RowActions, StaggerBody, TwoLines } from './CentresView.styles'
import { useCentreExport } from './useCentreExport'

import type { PlatformCentreDto } from 'src/api/model'

type CentresTableProps = {
  centres: PlatformCentreDto[]
  onModules: (centre: PlatformCentreDto) => void
  onInvite: (centre: PlatformCentreDto) => void
  onRestore: (centre: PlatformCentreDto) => void
  onRequestSupport: (centre: PlatformCentreDto) => void
  onResetAdmin: (centre: PlatformCentreDto) => void
  // Centres where the caller already has a pending request or an active grant: no second request (409).
  openRequestCentreIds: ReadonlySet<string>
}

const Status = ({ centre }: { centre: PlatformCentreDto }) => {
  const { t, i18n } = useTranslation()
  if (centre.status === 'active') return <StatusBadge tone="done">{t('platform.centres.status.active')}</StatusBadge>
  if (centre.status === 'prelive')
    return <StatusBadge tone="accent">{t('platform.centres.status.prelive')}</StatusBadge>
  return (
    <TwoLines>
      <span>
        <StatusBadge tone="pending">{t('platform.centres.status.suspended')}</StatusBadge>
      </span>
      {centre.suspendedAt && (
        <Typography variant="caption" component="p">
          {t('platform.centres.suspendedSince', {
            date: formatCalendarDate(centre.suspendedAt, centre.timezone, i18n.language),
          })}
        </Typography>
      )}
    </TwoLines>
  )
}

// The centres of screen-platform-centres: name with its configuration, booking domain, status, actions.
export const CentresTable = ({
  centres,
  onModules,
  onInvite,
  onRestore,
  onRequestSupport,
  onResetAdmin,
  openRequestCentreIds,
}: CentresTableProps) => {
  const { t } = useTranslation()
  const exportCentre = useCentreExport()
  const settled = usePageSettled()
  return (
    <TableFrame>
      <DataTable aria-label={t('platform.centres.title')}>
        <thead>
          <tr>
            <th scope="col">{t('platform.centres.column.centre')}</th>
            <th scope="col">{t('platform.centres.column.domain')}</th>
            <th scope="col">{t('platform.centres.column.status')}</th>
            <th scope="col">{t('platform.centres.column.actions')}</th>
          </tr>
        </thead>
        <StaggerBody settled={settled}>
          {centres.map((centre) => (
            <tr key={centre.id}>
              <td>
                <Typography variant="subtitle1">{centre.name}</Typography>
                <Typography variant="caption" component="p">
                  {centreMeta(centre, t)}
                </Typography>
                {centre.modulesOff.length > 0 && (
                  <Typography variant="caption" component="p">
                    {centreModulesOff(centre, t)}
                  </Typography>
                )}
              </td>
              <td>
                {centre.webHost}
                {centre.customDomain && (
                  <Typography variant="caption" component="p">
                    {t('platform.centres.customDomain')}
                  </Typography>
                )}
              </td>
              <td>
                <Status centre={centre} />
              </td>
              <td>
                <RowActions>
                  <CentreStatusAction centre={centre} />
                  <CentreRowMenu
                    centre={centre}
                    onModules={() => {
                      onModules(centre)
                    }}
                    onExport={() => {
                      exportCentre(centre)
                    }}
                    onRestore={() => {
                      onRestore(centre)
                    }}
                    onInvite={() => {
                      onInvite(centre)
                    }}
                    onRequestSupport={
                      centre.status !== 'suspended' && !openRequestCentreIds.has(centre.id)
                        ? () => {
                            onRequestSupport(centre)
                          }
                        : undefined
                    }
                    onResetAdmin={() => {
                      onResetAdmin(centre)
                    }}
                  />
                </RowActions>
              </td>
            </tr>
          ))}
        </StaggerBody>
      </DataTable>
    </TableFrame>
  )
}
