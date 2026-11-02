import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { PASSES_ROUTE } from 'src/app/routes'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { Narrow } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PageStack } from 'src/components/PageStack'
import { CardPaperButton } from 'src/components/PaperButton'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'

// G-V6: the product went off sale meanwhile, so there is nothing to pay for. `atDesk`: the home page offered it online,
// but this centre can't take the money yet (no gateway), and the desk sells it (G-CM5).
export const OffSale = ({ atDesk = false }: { atDesk?: boolean }) => {
  const { t } = useTranslation()
  const { vouchersOnly } = usePassesTab()
  return (
    <PageStack>
      <CheckoutTitle to={PASSES_ROUTE} />
      <Narrow>
        <Notice tone="caution" role="status">
          <InfoIcon />
          <span>{t(atDesk ? 'passes.buy.atDesk' : 'errors.PRODUCT_NOT_ON_SALE')}</span>
        </Notice>
        <CardPaperButton component={Link} to={PASSES_ROUTE}>
          {t(vouchersOnly ? 'passes.vouchersOnly.back' : 'passes.checkout.back')}
        </CardPaperButton>
      </Narrow>
    </PageStack>
  )
}
