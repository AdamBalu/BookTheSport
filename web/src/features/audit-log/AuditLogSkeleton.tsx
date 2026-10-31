import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { TableFrame } from 'src/components/DataTable.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { HiddenText } from 'src/components/visuallyHidden'

import { CardList, CardRow, LogTable } from './AuditLogView.styles'

// The widths the drawn skeleton varies over (G-A1 "Loading"), as a share of the action and object columns.
const ROW_WIDTHS = ['70%', '95%', '60%', '85%', '100%', '65%', '80%', '55%']
const CARD_WIDTHS = ['60%', '80%', '50%', '70%']

// The list's shape while it loads: the table with its head, on a phone the cards.
export const AuditLogSkeleton = () => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  return (
    <>
      <HiddenText role="status">{t('auditLog.loading')}</HiddenText>
      {sheet ? (
        <CardList aria-busy="true">
          {CARD_WIDTHS.map((width) => (
            <CardRow key={width} aria-hidden>
              <Skeleton variant="text" />
              <Skeleton variant="text" width={width} />
            </CardRow>
          ))}
        </CardList>
      ) : (
        <TableFrame>
          <LogTable aria-busy="true">
            <thead>
              <tr>
                <th scope="col">{t('auditLog.column.time')}</th>
                <th scope="col">{t('auditLog.column.staff')}</th>
                <th scope="col">{t('auditLog.column.action')}</th>
                <th scope="col">{t('auditLog.column.object')}</th>
              </tr>
            </thead>
            <tbody>
              {ROW_WIDTHS.map((width) => (
                <tr key={width} aria-hidden>
                  <td>
                    <Skeleton variant="text" />
                  </td>
                  <td>
                    <Skeleton variant="text" />
                  </td>
                  <td>
                    <Skeleton variant="text" width={width} />
                  </td>
                  <td>
                    <Skeleton variant="text" width={width} />
                  </td>
                </tr>
              ))}
            </tbody>
          </LogTable>
        </TableFrame>
      )}
    </>
  )
}
