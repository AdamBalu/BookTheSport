import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Button } from '@mui/material'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { BOOK_ROUTE, MY_PAYMENTS_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { CheckIcon } from 'src/components/icons/icons'
import { ConfirmationSkeleton } from 'src/components/order-confirmation/ConfirmationSkeleton'
import { OrderConfirmation } from 'src/components/order-confirmation/OrderConfirmation'
import { CardPaperButton } from 'src/components/PaperButton'

import { PaymentDocument } from './PaymentDocument'
import { paymentOrderId } from './paymentOrder'
import { ReturnLayout } from './ReturnLayout'

import type { MyPaymentDto } from 'src/api/model'

// "Zaplaceno" (G-P2): the composition of screen-booking-confirmed plus the document where the money was for a booking
// still to come, and the plain result where it settled something past, such as a debt (§2.12). The order is read
// afresh: the page may hold its answer from before the money, with no code yet.
export const PaidOutcome = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const orderId = paymentOrderId(payment)
  const order = useMyOrdersGet(orderId ?? '', {
    query: { enabled: orderId !== null, retry: false, refetchOnMount: 'always' },
  })
  const [first] = order.data?.bookings ?? []
  if (orderId !== null && !order.isError && (!first || first.status === 'held')) return <ConfirmationSkeleton />
  if (order.data && first?.qrToken)
    return (
      <OrderConfirmation
        order={order.data}
        first={first}
        title={t('paymentReturn.paid.title')}
        paymentLabel={t('paymentReturn.online')}
        document={<PaymentDocument payment={payment} />}
      />
    )
  return (
    <ReturnLayout
      tone="accent"
      icon={<CheckIcon />}
      title={t('paymentReturn.paid.title')}
      message={payment.topUp ? undefined : t('paymentReturn.paid.debt', { price: money(payment.amountMinor) })}
      actions={
        <>
          <CardPaperButton component={Link} to={MY_PAYMENTS_ROUTE}>
            {t('paymentReturn.myPayments')}
          </CardPaperButton>
          <Button variant="text" component={Link} to={BOOK_ROUTE}>
            {t('paymentReturn.book')}
          </Button>
        </>
      }
    >
      <PaymentDocument payment={payment} />
    </ReturnLayout>
  )
}
