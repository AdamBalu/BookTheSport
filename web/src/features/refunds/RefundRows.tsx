import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { TableFrame } from 'src/components/DataTable.styles'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PaperButton } from 'src/components/PaperButton'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { StatusBadge } from 'src/components/StatusBadge'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import {
  AmountText,
  CardActions,
  CardEnd,
  CardLines,
  Lines,
  MutedName,
  RefundCard,
  RefundTable,
  RowActions,
} from './Refunds.styles'
import { useRefundRowText } from './useRefundRowText'

import type { RefundRowDto } from 'src/api/model'

export type RefundRowActions = {
  onResolve: (row: RefundRowDto, outcome: 'accepted' | 'failed') => void
  // Null under "Ostatní": a failed refund there has nothing left to send, so another try could only be refused.
  onReissue: ((row: RefundRowDto) => void) | null
}

type RowsProps = RefundRowActions & { label: string; rows: readonly RefundRowDto[] }

// What a person can do with a refund: an unknown outcome is resolved either way; a failed one goes out again; a later
// rejection, which Comgate reports only by e-mail, can still be recorded on an accepted gateway refund (design §2.7).
const Actions = ({ row, onResolve, onReissue }: RefundRowActions & { row: RefundRowDto }) => {
  const { t } = useTranslation()
  // Mockup .btn.secondary: the paper fill on the table's row, the canvas fill inside a phone's list.
  const Action = useSheetLayout() ? SecondaryButton : PaperButton
  if (row.status === 'needs_check')
    return (
      <>
        <Action
          size="small"
          onClick={() => {
            onResolve(row, 'accepted')
          }}
        >
          {t('refunds.action.done')}
        </Action>
        <Action
          size="small"
          onClick={() => {
            onResolve(row, 'failed')
          }}
        >
          {t('refunds.action.notDone')}
        </Action>
      </>
    )
  if (row.status === 'failed' && row.paymentId !== null && onReissue)
    return (
      <Action
        size="small"
        onClick={() => {
          onReissue(row)
        }}
      >
        {t('refunds.action.reissue')}
      </Action>
    )
  if (row.status === 'accepted' && row.tender === 'gateway')
    return (
      <Button
        variant="text"
        size="small"
        onClick={() => {
          onResolve(row, 'failed')
        }}
      >
        {t('refunds.action.notDone')}
      </Button>
    )
  return null
}

const hasActions = (row: RefundRowDto, reissues: boolean) =>
  row.status === 'needs_check' ||
  (row.status === 'failed' && row.paymentId !== null && reissues) ||
  (row.status === 'accepted' && row.tender === 'gateway')

// G-P4's table and, on a phone, its list.
export const RefundRows = ({ label, rows, onResolve, onReissue }: RowsProps) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const textOf = useRefundRowText()
  const actions = { onResolve, onReissue }
  if (sheet)
    return (
      <ListSurface aria-label={label}>
        {rows.map((row) => {
          const text = textOf(row)
          return (
            <RefundCard key={row.id}>
              <CardLines>
                <Typography
                  variant="subtitle1"
                  component="span"
                  color={row.customer.anonymised ? 'text.secondary' : undefined}
                >
                  {text.customer}
                </Typography>
                <Typography variant="caption" component="span">
                  {`${text.reason} · ${text.where}`}
                </Typography>
                <Typography variant="caption" component="span" className="tnum">
                  {text.when}
                </Typography>
              </CardLines>
              <CardEnd>
                <AmountText variant="subtitle1" component="span">
                  {text.amount}
                </AmountText>
                <StatusBadge tone={text.tone}>{text.status}</StatusBadge>
              </CardEnd>
              {hasActions(row, onReissue !== null) && (
                <CardActions>
                  <Actions row={row} {...actions} />
                </CardActions>
              )}
              {row.document && (
                <CardActions>
                  <DocumentDownload document={row.document} />
                </CardActions>
              )}
            </RefundCard>
          )
        })}
      </ListSurface>
    )
  return (
    <TableFrame>
      <RefundTable aria-label={label}>
        <thead>
          <tr>
            <th scope="col" className="num">
              {t('refunds.column.amount')}
            </th>
            <th scope="col">{t('refunds.column.customer')}</th>
            <th scope="col">{t('refunds.column.reason')}</th>
            <th scope="col">{t('refunds.column.status')}</th>
            <th scope="col" aria-label={t('refunds.column.actions')} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const text = textOf(row)
            return (
              <tr key={row.id}>
                <td className="num">
                  <AmountText variant="subtitle1" component="span">
                    {text.amount}
                  </AmountText>
                </td>
                <td className="wrap">
                  <Lines>
                    {row.customer.anonymised ? <MutedName>{text.customer}</MutedName> : <span>{text.customer}</span>}
                    <Typography variant="caption" component="span" className="tnum">
                      {text.when}
                    </Typography>
                  </Lines>
                </td>
                <td className="wrap">
                  <Lines>
                    <span>{text.reason}</span>
                    <Typography variant="caption" component="span">
                      {text.where}
                    </Typography>
                  </Lines>
                </td>
                <td>
                  <StatusBadge tone={text.tone}>{text.status}</StatusBadge>
                </td>
                <td className="end">
                  <RowActions>
                    <Actions row={row} {...actions} />
                    {row.document && <DocumentDownload document={row.document} />}
                  </RowActions>
                </td>
              </tr>
            )
          })}
        </tbody>
      </RefundTable>
    </TableFrame>
  )
}
