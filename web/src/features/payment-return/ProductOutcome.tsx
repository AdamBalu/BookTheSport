import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { PASSES_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { AlertIcon, CheckIcon, CloseIcon } from 'src/components/icons/icons'
import { CardPaperButton } from 'src/components/PaperButton'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'

import { PaymentDocument } from './PaymentDocument'
import { ProductPaidSummary, ProductSummary } from './ProductSummary'
import { ReturnLayout } from './ReturnLayout'

import type { MyPaymentDto } from 'src/api/model'

// A product's result on the return page (G-V7), the same page as G-P2 with the way to "Moje permanentky". No QR code and
// no calendar: nothing here is a booking. A voucher's PDF is prepared after the money, so the page only says where it
// will be. The URL says nothing: `outcome` is the server's answer.
export const ProductOutcome = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const { vouchersOnly } = usePassesTab()
  if (payment.outcome === 'paid')
    return (
      <ReturnLayout
        tone="accent"
        icon={<CheckIcon />}
        title={t('paymentReturn.paid.title')}
        message={payment.productKind === 'gift_voucher' ? t('paymentReturn.product.voucherLater') : undefined}
        actions={
          <CardPaperButton component={Link} to={PASSES_ROUTE}>
            {t(vouchersOnly ? 'paymentReturn.product.vouchersOnly.mine' : 'paymentReturn.product.mine')}
          </CardPaperButton>
        }
      >
        <ProductPaidSummary payment={payment} />
        <PaymentDocument payment={payment} />
      </ReturnLayout>
    )
  const cancelled = payment.outcome === 'cancelled'
  return (
    <ReturnLayout
      tone={cancelled ? 'warning' : 'danger'}
      icon={cancelled ? <CloseIcon /> : <AlertIcon />}
      title={t(cancelled ? 'paymentReturn.cancelled.title' : 'paymentReturn.failed.title')}
      message={t('paymentReturn.productPayment')}
      actions={
        <Button component={Link} to={PASSES_ROUTE}>
          {t(vouchersOnly ? 'paymentReturn.product.vouchersOnly.back' : 'paymentReturn.product.back')}
        </Button>
      }
    >
      <ProductSummary payment={payment} />
    </ReturnLayout>
  )
}
