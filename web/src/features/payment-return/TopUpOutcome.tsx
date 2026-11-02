import { useTranslation } from 'react-i18next'

import { AlertIcon, CloseIcon } from 'src/components/icons/icons'

import { BackToWallet } from './BackToWallet'
import { ReturnLayout } from './ReturnLayout'
import { TopUpDone } from './TopUpDone'
import { TopUpSummary } from './TopUpSummary'

import type { MyPaymentDto } from 'src/api/model'

// A top-up's result on the return page (G-KC2). The URL says nothing here: `outcome` is the server's answer.
export const TopUpOutcome = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  if (payment.outcome === 'paid') return <TopUpDone payment={payment} />
  const cancelled = payment.outcome === 'cancelled'
  return (
    <ReturnLayout
      tone={cancelled ? 'warning' : 'danger'}
      icon={cancelled ? <CloseIcon /> : <AlertIcon />}
      title={t(cancelled ? 'paymentReturn.cancelled.title' : 'paymentReturn.failed.title')}
      message={t('paymentReturn.topUp.notPosted')}
      actions={<BackToWallet />}
    >
      <TopUpSummary payment={payment} />
    </ReturnLayout>
  )
}
