import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Fade, IconButton, Modal, Skeleton, Slide, Typography, useMediaQuery } from '@mui/material'

import { useDeskPaymentsGet } from 'src/api/endpoints/payments/payments'
import { motion, reducedMotionQuery } from 'src/app/motion'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { CloseIcon } from 'src/components/icons/icons'
import { CreateRefundDialog } from 'src/components/payment/CreateRefundDialog'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { mayRefund } from 'src/components/payment/mayRefund'
import { Grabber, Sheet } from 'src/components/surface/ResponsiveSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { useSurfaceDurations } from 'src/components/surface/useSurfaceDurations'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { formatMinute, wallClock } from 'src/utils/localTime'

import { Block, Lines, PanelActions, PanelHead, PaymentPanel } from './DailyPayments.styles'
import { DeskInvoiceDialog } from './DeskInvoiceDialog'
import { useDailyRowText } from './useDailyRowText'

import type { ReactNode } from 'react'
import type { DailyRowDto, DeskPaymentDto } from 'src/api/model'

const EASING = { enter: motion.ease, exit: motion.ease }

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

type SurfaceProps = { open: boolean; label: string; onClose: () => void; children: ReactNode }

// The raised panel at the right edge; on a phone the bottom sheet the mockup draws.
const Surface = ({ open, label, onClose, children }: SurfaceProps) => {
  const sheet = useSheetLayout()
  const { exitOnly, backdrop } = useSurfaceDurations()
  const reduced = useMediaQuery(reducedMotionQuery)
  if (sheet)
    return (
      <Modal open={open} onClose={onClose} slotProps={{ backdrop: { transitionDuration: backdrop } }}>
        <Fade in={open} timeout={exitOnly}>
          <Sheet role="dialog" aria-modal="true" aria-label={label} elevation={0}>
            <Grabber />
            {children}
          </Sheet>
        </Fade>
      </Modal>
    )
  return (
    <PaymentPanel
      anchor="right"
      open={open}
      onClose={onClose}
      transitionDuration={motion.state}
      slots={reduced ? { transition: Fade } : { transition: Slide }}
      slotProps={{
        backdrop: { invisible: true },
        transition: { appear: true, easing: EASING },
        paper: { role: 'dialog', 'aria-modal': true, 'aria-label': label },
      }}
    >
      {children}
    </PaymentPanel>
  )
}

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
      <Surface open={row !== null} label={t('dailyPayments.drawerPanel.label', { customer })} onClose={onClose}>
        <PanelHead>
          <div>
            <Typography variant="h2" component="h2" className="tnum">
              {payment ? money(payment.amountMinor) : <Skeleton variant="text" width={96} />}
            </Typography>
            <Typography variant="caption" component="p">
              {customer}
            </Typography>
          </div>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </PanelHead>
        {payment ? (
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
        ) : (
          <DetailSkeleton />
        )}
      </Surface>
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
