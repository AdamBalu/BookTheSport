import { useTranslation } from 'react-i18next'

import { TableFrame } from 'src/components/DataTable.styles'

import { ActionLine, Detail, LogTable, ObjectLink } from './AuditLogView.styles'
import { useAuditRowText } from './useAuditRowText'

import type { AuditLogRowDto } from 'src/api/model'

// The table of screen-admin-audit-log: a row with somewhere to go opens it through its object's link.
export const AuditLogTable = ({ rows, busy }: { rows: readonly AuditLogRowDto[]; busy: boolean }) => {
  const { t } = useTranslation()
  const textOf = useAuditRowText()
  return (
    <TableFrame>
      <LogTable aria-label={t('auditLog.title')} aria-busy={busy}>
        <thead>
          <tr>
            <th scope="col">{t('auditLog.column.time')}</th>
            <th scope="col">{t('auditLog.column.staff')}</th>
            <th scope="col">{t('auditLog.column.action')}</th>
            <th scope="col">{t('auditLog.column.object')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { time, actor, action, Icon, detail, object, to } = textOf(row)
            return (
              <tr key={row.id}>
                <td className="tnum">{time}</td>
                <td>{actor}</td>
                <td className="wrap">
                  <ActionLine>
                    <Icon />
                    {action}
                  </ActionLine>
                  {detail && (
                    <Detail variant="caption" component="p">
                      {detail}
                    </Detail>
                  )}
                </td>
                <td className={object.muted ? 'muted' : 'wrap'}>
                  {to ? <ObjectLink to={to}>{object.text}</ObjectLink> : object.text}
                </td>
              </tr>
            )
          })}
        </tbody>
      </LogTable>
    </TableFrame>
  )
}
