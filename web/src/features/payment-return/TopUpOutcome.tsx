import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { WALLET_ROUTE } from 'src/app/routes'
import { tokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { AlertIcon, CheckIcon, CloseIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { PaymentDocument } from './PaymentDocument'
import { ReturnLayout } from './ReturnLayout'
import { TopUpSummary } from './TopUpSummary'

import type { MyPaymentDto } from 'src/api/model'

const FigureSkeleton = styled(Skeleton)({ marginInline: 'auto' })

const BackToWallet = () => {
  const { t } = useTranslation()
  return (
    <Button component={Link} to={WALLET_ROUTE}>
      {t('paymentReturn.topUp.back')}
    </Button>
  )
}

// "Kredit je dobitý" (G-KC2): the balance is the server's, read once the server says the money is here, and it glides
// up from what it was. The document follows when it is rendered.
const TopUpDone = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const wallet = useWalletGetWallet({ query: { refetchOnMount: 'always' } })
  const balance = wallet.data?.balanceMinor
  return (
    <ReturnLayout
      tone="accent"
      icon={<CheckIcon />}
      title={t('paymentReturn.topUp.done')}
      message={t('paymentReturn.topUp.newBalance')}
      actions={<BackToWallet />}
    >
      <Typography variant="figure" align="center">
        {balance === undefined ? (
          <FigureSkeleton variant="text" width="40%" height={tokens.type.figure.size} />
        ) : (
          <NumberGlide
            value={balance}
            from={Math.max(0, balance - payment.amountMinor)}
            format={money}
            step={MINOR_PER_MAJOR}
          />
        )}
      </Typography>
      <TopUpSummary payment={payment} />
      <PaymentDocument payment={payment} numberOnly />
    </ReturnLayout>
  )
}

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
