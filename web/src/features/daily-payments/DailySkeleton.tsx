import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { TableFrame } from 'src/components/DataTable.styles'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { HiddenText } from 'src/components/visuallyHidden'

import { ItemLines, MoneyTable } from './DailyPayments.styles'

const ROWS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']
const COLUMNS = ['time', 'customer', 'item', 'method', 'staff', 'amount'] as const

// The day's shape while it loads (G-P5 "Loading"): the table with its head, on a phone the list.
export const DailySkeleton = () => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  return (
    <>
      <HiddenText role="status">{t('common.loading')}</HiddenText>
      {sheet ? (
        <ListSurface aria-busy="true">
          {ROWS.map((row) => (
            <ListRow key={row} aria-hidden>
              <ItemLines>
                <Skeleton variant="text" width="60%" />
                <Skeleton variant="text" width="80%" />
              </ItemLines>
            </ListRow>
          ))}
        </ListSurface>
      ) : (
        <TableFrame>
          <MoneyTable aria-busy="true">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column} scope="col">
                    {t(`dailyPayments.column.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row} aria-hidden>
                  {COLUMNS.map((column) => (
                    <td key={column}>
                      <Skeleton variant="text" />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </MoneyTable>
        </TableFrame>
      )}
    </>
  )
}
