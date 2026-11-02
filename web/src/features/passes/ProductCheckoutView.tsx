import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { Card, Skeleton } from '@mui/material'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useMyProductOrdersGetDeskShop, useMyProductOrdersGetShop } from 'src/api/endpoints/payments/payments'
import { PASSES_ROUTE } from 'src/app/routes'
import { tokens } from 'src/app/tokens'
import { ErrorView } from 'src/components/ErrorView'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { BookingRow, Grow, MainColumn, Page, SideCard, Summary } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'

import { OffSale } from './OffSale'
import { ProductCheckoutForm } from './ProductCheckoutForm'

const CheckoutShape = () => {
  const { t } = useTranslation()
  return (
    <Page role="status" aria-busy="true" aria-label={t('checkout.title')}>
      <CheckoutTitle to={PASSES_ROUTE} />
      <MainColumn>
        <BookingRow>
          <Grow>
            <Skeleton variant="text" width="50%" />
            <Skeleton variant="text" width="70%" />
          </Grow>
          <Skeleton variant="text" width="15%" />
        </BookingRow>
        <Card>
          <Skeleton variant="text" width="60%" />
        </Card>
      </MainColumn>
      <SideCard>
        <Summary>
          <Skeleton variant="text" width="100%" />
        </Summary>
        <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
      </SideCard>
    </Page>
  )
}

// screen-product-checkout (G-V6): one product from the customer's own shop, so a figure here is what `start` compares
// against. A product no longer on it reads as off sale, with nothing to pay for. The wallet says whether money is owed
// before the button is offered. The public home can't know of a missing gateway, so its tile may lead here for a product
// not on the shop: if the desk sells it, the page says so.
export const ProductCheckoutView = () => {
  const { productId = '' } = useParams()
  const shop = useMyProductOrdersGetShop({ query: { refetchOnMount: 'always' } })
  const wallet = useWalletGetWallet({ query: { refetchOnMount: 'always' } })
  const product = shop.data?.find(({ id }) => id === productId)
  const missing = shop.isSuccess && !product
  const desk = useMyProductOrdersGetDeskShop({ query: { enabled: missing } })
  if (shop.isError) return <ErrorView />
  return (
    <LoadSwap loading={shop.isPending || wallet.isPending || (missing && desk.isPending)} skeleton={<CheckoutShape />}>
      {product ? (
        <ProductCheckoutForm key={product.id} product={product} />
      ) : (
        <OffSale atDesk={desk.data?.some(({ id }) => id === productId) ?? false} />
      )}
    </LoadSwap>
  )
}
