import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { TableFrame } from 'src/components/DataTable.styles'
import { ListRowBone, ListSurface } from 'src/components/ListSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { HiddenText } from 'src/components/visuallyHidden'

import { Block, CardAmount, Columns, ColumnStack, ItemLines, MoneyTable, SumRow } from './DailyPayments.styles'

const ROWS = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']
const COLUMNS = ['time', 'customer', 'item', 'method', 'staff', 'amount'] as const
// A summary list's rows: the methods a day has, then a day's usual staff.
const SUMMARY_LISTS = [
  { key: 'byMethod', rows: ['cash', 'card', 'online', 'voucher'] },
  { key: 'byStaff', rows: ['first', 'second'] },
] as const

const AmountBone = () => (
  <CardAmount variant="subtitle1" component="span">
    <Skeleton variant="text" width="4em" />
  </CardAmount>
)

const Line = ({ variant, width }: { variant: 'subtitle1' | 'caption'; width: string }) => (
  <Typography variant={variant} component="span">
    <Skeleton variant="text" width={width} />
  </Typography>
)

// The day's shape while it loads (G-P5 "Loading"): the table with its head, on a phone the list, and the plain lists.
export const DailySkeleton = () => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  return (
    <>
      <HiddenText role="status">{t('common.loading')}</HiddenText>
      <Columns aria-busy="true">
        <ColumnStack>
          {sheet ? (
            <ListSurface>
              {ROWS.map((row) => (
                <ListRowBone key={row} aria-hidden>
                  <ItemLines>
                    <Line variant="subtitle1" width="55%" />
                    <Line variant="caption" width="85%" />
                    <Line variant="caption" width="60%" />
                  </ItemLines>
                  <AmountBone />
                </ListRowBone>
              ))}
            </ListSurface>
          ) : (
            <TableFrame>
              <MoneyTable>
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
        </ColumnStack>
        <ColumnStack aria-hidden>
          {SUMMARY_LISTS.map(({ key, rows }) => (
            <Block key={key}>
              <Typography variant="subtitle1" component="p">
                {t(`dailyPayments.${key}`)}
              </Typography>
              <ListSurface>
                {rows.map((row) => (
                  <SumRow key={row}>
                    <ItemLines>
                      <Line variant="subtitle1" width="45%" />
                      <Line variant="caption" width="30%" />
                    </ItemLines>
                    <AmountBone />
                  </SumRow>
                ))}
              </ListSurface>
            </Block>
          ))}
          <Block>
            <Typography variant="subtitle1" component="p">
              {t('dailyPayments.drawer.title')}
            </Typography>
            <Skeleton variant="rounded" height={mockupTokens.dailyPayments.skeletonDrawer} />
          </Block>
        </ColumnStack>
      </Columns>
    </>
  )
}
