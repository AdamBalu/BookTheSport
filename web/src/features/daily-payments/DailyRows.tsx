import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { TableFrame } from 'src/components/DataTable.styles'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { Amount, CardAmount, ItemLines, MethodLine, MoneyTable, Muted, RowOpen } from './DailyPayments.styles'
import { useDailyRowText } from './useDailyRowText'

import type { DailyRowDto } from 'src/api/model'

type RowsProps = { rows: readonly DailyRowDto[]; onOpen: (row: DailyRowDto) => void }

// The table of G-P5: a row with a payment opens its drawer through the name, stretched over the row. A test row is marked,
// and its amount is muted because it is in no sum.
export const DailyTable = ({ rows, onOpen }: RowsProps) => {
  const { t } = useTranslation()
  const textOf = useDailyRowText()
  return (
    <TableFrame>
      <MoneyTable aria-label={t('dailyPayments.title')}>
        <thead>
          <tr>
            <th scope="col">{t('dailyPayments.column.time')}</th>
            <th scope="col">{t('dailyPayments.column.customer')}</th>
            <th scope="col">{t('dailyPayments.column.item')}</th>
            <th scope="col">{t('dailyPayments.column.method')}</th>
            <th scope="col">{t('dailyPayments.column.staff')}</th>
            <th scope="col" className="num">
              {t('dailyPayments.column.amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const text = textOf(row)
            const name = row.customer.anonymised ? <Muted>{text.customer}</Muted> : text.customer
            return (
              <tr key={`${row.kind}|${row.id}`}>
                <td className="tnum">{text.time}</td>
                <td className="wrap">
                  {row.paymentId === null ? (
                    name
                  ) : (
                    <RowOpen
                      onClick={() => {
                        onOpen(row)
                      }}
                    >
                      {name}
                    </RowOpen>
                  )}
                </td>
                <td className="wrap">{text.item}</td>
                <td>
                  <MethodLine>
                    {text.method}
                    {row.testMode && <StatusBadge tone="neutral">{t('dailyPayments.test')}</StatusBadge>}
                  </MethodLine>
                </td>
                <td>{text.staff ?? t('dailyPayments.noStaff')}</td>
                <td className="num">
                  <Amount muted={row.testMode}>{text.amount}</Amount>
                </td>
              </tr>
            )
          })}
        </tbody>
      </MoneyTable>
    </TableFrame>
  )
}

// The same on a phone: each row an item of the list, the whole of it the button.
export const DailyCards = ({ rows, onOpen }: RowsProps) => {
  const { t } = useTranslation()
  const textOf = useDailyRowText()
  return (
    <ListSurface>
      {rows.map((row) => {
        const text = textOf(row)
        const who = row.testMode
          ? t('dailyPayments.testLower')
          : (text.staff ?? (row.method === 'credit' ? null : t('dailyPayments.noStaff')))
        const content = (
          <>
            <ItemLines>
              <Typography
                variant="subtitle1"
                component="span"
                color={row.customer.anonymised ? 'text.secondary' : undefined}
              >
                {text.customer}
              </Typography>
              <Typography variant="caption" component="span" className="tnum">
                {`${text.time} · ${text.item}`}
              </Typography>
              <Typography variant="caption" component="span">
                {who === null ? text.method : `${text.method} · ${who}`}
              </Typography>
            </ItemLines>
            <CardAmount variant="subtitle1" component="span">
              <Amount muted={row.testMode}>{text.amount}</Amount>
            </CardAmount>
          </>
        )
        return row.paymentId === null ? (
          <ListRow key={`${row.kind}|${row.id}`}>{content}</ListRow>
        ) : (
          <ListRowButton
            key={`${row.kind}|${row.id}`}
            onClick={() => {
              onOpen(row)
            }}
          >
            {content}
          </ListRowButton>
        )
      })}
    </ListSurface>
  )
}
