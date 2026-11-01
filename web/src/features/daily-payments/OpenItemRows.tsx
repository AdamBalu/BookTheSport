import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { TableFrame } from 'src/components/DataTable.styles'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PaperButton } from 'src/components/PaperButton'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import {
  Amount,
  CardAmount,
  ItemActions,
  ItemLines,
  MoneyTable,
  Muted,
  OpenCard,
  TableActions,
} from './DailyPayments.styles'
import { useOpenItemText } from './useOpenItemText'

import type { OpenItemDto } from 'src/api/model'

type RowsProps = {
  items: readonly OpenItemDto[]
  canWriteOff: boolean
  onTake: (item: OpenItemDto) => void
  onWriteOff: (item: OpenItemDto) => void
}

const keyOf = ({ duePartId, bookingId }: OpenItemDto) => `${duePartId}|${bookingId ?? ''}`

const RowButtons = ({ item, canWriteOff, onTake, onWriteOff }: Omit<RowsProps, 'items'> & { item: OpenItemDto }) => {
  const { t } = useTranslation()
  // Mockup .btn.secondary: the paper fill on the table's row, the canvas fill inside a phone's list.
  const Take = useSheetLayout() ? SecondaryButton : PaperButton
  return (
    <>
      <Take
        size="small"
        onClick={() => {
          onTake(item)
        }}
      >
        {t('dailyPayments.open.take')}
      </Take>
      {canWriteOff && (
        <Button
          variant="text"
          size="small"
          onClick={() => {
            onWriteOff(item)
          }}
        >
          {t('dailyPayments.open.writeOff')}
        </Button>
      )}
    </>
  )
}

// G-P5's table of what is unpaid.
export const OpenItemTable = ({ items, ...actions }: RowsProps) => {
  const { t } = useTranslation()
  const textOf = useOpenItemText()
  return (
    <TableFrame>
      <MoneyTable aria-label={t('dailyPayments.tab.open')}>
        <thead>
          <tr>
            <th scope="col">{t('dailyPayments.open.due')}</th>
            <th scope="col">{t('dailyPayments.column.customer')}</th>
            <th scope="col">{t('dailyPayments.column.item')}</th>
            <th scope="col" className="num">
              {t('dailyPayments.column.amount')}
            </th>
            <th scope="col" aria-label={t('dailyPayments.open.actions')} />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const text = textOf(item)
            return (
              <tr key={keyOf(item)}>
                <td className="tnum">{text.due}</td>
                <td className="wrap">{item.customer.anonymised ? <Muted>{text.customer}</Muted> : text.customer}</td>
                <td className="wrap">{text.label}</td>
                <td className="num">
                  <Amount>{text.amount}</Amount>
                </td>
                <td className="end">
                  <TableActions>
                    <RowButtons item={item} {...actions} />
                  </TableActions>
                </td>
              </tr>
            )
          })}
        </tbody>
      </MoneyTable>
    </TableFrame>
  )
}

// The same on a phone: the lines and the amount, the buttons under them.
export const OpenItemCards = ({ items, ...actions }: RowsProps) => {
  const { t } = useTranslation()
  const textOf = useOpenItemText()
  return (
    <ListSurface>
      {items.map((item) => {
        const text = textOf(item)
        return (
          <OpenCard key={keyOf(item)}>
            <ItemLines>
              <Typography
                variant="subtitle1"
                component="span"
                color={item.customer.anonymised ? 'text.secondary' : undefined}
              >
                {text.customer}
              </Typography>
              <Typography variant="caption" component="span">
                {text.label}
              </Typography>
              <Typography variant="caption" component="span" className="tnum">
                {t('dailyPayments.open.dueOn', { date: text.due })}
              </Typography>
            </ItemLines>
            <CardAmount variant="subtitle1" component="span">
              {text.amount}
            </CardAmount>
            <ItemActions>
              <RowButtons item={item} {...actions} />
            </ItemActions>
          </OpenCard>
        )
      })}
    </ListSurface>
  )
}
