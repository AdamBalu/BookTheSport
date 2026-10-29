import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { Person, Table, TableFrame } from './StaffView.styles'

const ROWS = 3
const COLUMNS = 4

// The table's shape while the list loads: avatar + name lines, then the short cells.
export const StaffTableSkeleton = () => {
  const { t } = useTranslation()
  return (
    <TableFrame aria-busy="true" aria-label={t('common.loading')}>
      <Table>
        <tbody>
          {Array.from({ length: ROWS }, (_, row) => (
            <tr key={row}>
              <td>
                <Person>
                  <Skeleton variant="circular" width={mockupTokens.space.avatar} height={mockupTokens.space.avatar} />
                  <Skeleton variant="text" width="60%" />
                </Person>
              </td>
              {Array.from({ length: COLUMNS }, (_, column) => (
                <td key={column}>
                  <Skeleton variant="text" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </TableFrame>
  )
}
