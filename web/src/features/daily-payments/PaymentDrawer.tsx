import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Skeleton, Typography } from '@mui/material'

import { useDeskPaymentsGet } from 'src/api/endpoints/payments/payments'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { CloseIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { CreateRefundDialog } from 'src/components/payment/CreateRefundDialog'
import { DeskInvoiceDialog } from 'src/components/payment/DeskInvoiceDialog'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { mayRefund } from 'src/components/payment/mayRefund'
import { SidePanel } from 'src/components/surface/SidePanel'
import { PanelHead } from 'src/components/surface/SidePanel.styles'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { formatMinute, wallClock } from 'src/utils/localTime'

import { Block, Lines, PanelActions } from './DailyPayments.styles'
import { useDailyRowText } from './useDailyRowText'

import type { DailyRowDto, DeskPaymentDto } from 'src/api/model'

const Line = ({ label, value }: { label: string; value: string }) => (
  <MoneyLine>
    <span className="muted">{label}</span>
    <span className="tnum">{value}</span>
  </MoneyLine>
)

type ContentProps = { row: DailyRowDto; payment: DeskPaymentDto; onRefund: () => void; onInvoice: () => void }

// G-P5: when and how, what it paid for, the documents, and the two actions. The DTO names no item per part, so "Položky" is
// the row's own line (a deviation in the plan's notes).
const PaymentDetail = ({ row, payment, onRefund, onInvoice }: ContentProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const staff = useMe().data?.staff
  const textOf = useDailyRowText()
  const paidAt = payment.paidAt === null ? null : wallClock(payment.paidAt, timezone)
  const method = t(`dailyPayments.method.${row.method}`)
  const invoiced = payment.documents.some((document) => document.kind === 'invoice')
  return (
    <>
      <Lines>
        {paidAt && (
          <Line
            label={t('dailyPayments.drawerPanel.paidAt')}
            value={`${formatDate(dayjs(paidAt.date), i18n.language)}, ${formatMinute(paidAt.minute)}`}
          />
        )}
        <Line
          label={t('dailyPayments.drawerPanel.method')}
          value={payment.testMode ? `${method} · ${t('dailyPayments.testLower')}` : method}
        />
        {payment.recordedByName !== null && (
          <Line label={t('dailyPayments.drawerPanel.staff')} value={payment.recordedByName} />
        )}
      </Lines>
      <Block>
        <Typography variant="subtitle1" component="h3">
          {t('dailyPayments.drawerPanel.items')}
        </Typography>
        <Line label={textOf(row).plainItem} value={money(payment.amountMinor)} />
      </Block>
      {payment.documents.length > 0 && (
        <Block>
          <Typography variant="subtitle1" component="h3">
            {t('dailyPayments.drawerPanel.documents')}
          </Typography>
          {payment.documents.map((document) => (
            <DocumentDownload key={document.id} document={document} />
          ))}
        </Block>
      )}
      <PanelActions>
        {!invoiced && payment.invoiceAllowed && (
          <SecondaryButton onClick={onInvoice}>{t('dailyPayments.drawerPanel.invoice')}</SecondaryButton>
        )}
        {mayRefund(staff) && payment.refundableMinor > 0 && (
          <SecondaryButton onClick={onRefund}>{t('dailyPayments.drawerPanel.refund')}</SecondaryButton>
        )}
      </PanelActions>
    </>
  )
}

const DetailSkeleton = () => (
  <Lines aria-busy="true">
    <Skeleton variant="text" />
    <Skeleton variant="text" />
    <Skeleton variant="text" />
  </Lines>
)

type PaymentDrawerProps = { row: DailyRowDto | null; onClose: () => void }

export const PaymentDrawer = ({ row, onClose }: PaymentDrawerProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const shown = useLastNonNull(row)
  const paymentId = shown?.paymentId ?? null
  const reading = useDeskPaymentsGet(paymentId ?? '', { query: { enabled: row !== null && paymentId !== null } })
  const [refundOf, setRefundOf] = useState<string | null>(null)
  const [invoice, setInvoice] = useState({ open: false, opens: 0 })
  if (!shown || paymentId === null) return null
  const payment = reading.data?.id === paymentId ? reading.data : undefined
  const customer = shown.customer.anonymised ? t('takePayment.anonymised') : shown.customer.name
  return (
    <>
      <SidePanel open={row !== null} label={t('dailyPayments.drawerPanel.label', { customer })} onClose={onClose}>
        <PanelHead>
          <div>
            <Typography variant="h2" component="h2" className="tnum">
              <LoadSwap inline loading={!payment} skeleton={<Skeleton variant="text" width={96} />}>
                {payment && money(payment.amountMinor)}
              </LoadSwap>
            </Typography>
            <Typography variant="caption" component="p">
              {customer}
            </Typography>
          </div>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </PanelHead>
        <LoadSwap loading={!payment} skeleton={<DetailSkeleton />}>
          {payment && (
            <PaymentDetail
              row={shown}
              payment={payment}
              onRefund={() => {
                setRefundOf(paymentId)
              }}
              onInvoice={() => {
                setInvoice(({ opens }) => ({ open: true, opens: opens + 1 }))
              }}
            />
          )}
        </LoadSwap>
      </SidePanel>
      <CreateRefundDialog
        request={refundOf === null ? null : { paymentId: refundOf }}
        onClose={() => {
          setRefundOf(null)
        }}
      />
      {payment && (
        <DeskInvoiceDialog
          key={invoice.opens}
          payment={payment}
          open={invoice.open}
          onClose={() => {
            setInvoice(({ opens }) => ({ open: false, opens }))
          }}
        />
      )}
    </>
  )
}
