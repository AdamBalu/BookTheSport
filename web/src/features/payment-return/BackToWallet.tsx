import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { WALLET_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'

export const BackToWallet = () => {
  const { t } = useTranslation()
  return (
    <Button component={Link} to={WALLET_ROUTE}>
      {t('paymentReturn.topUp.back')}
    </Button>
  )
}
