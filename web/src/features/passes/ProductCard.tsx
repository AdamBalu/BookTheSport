import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { BookingRow, Figure, Grow } from 'src/components/payment/Checkout.styles'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'

import { checkoutLines } from './passes.format'

import type { ProductDatesDto, ShopProductDto } from 'src/api/model'

type ProductCardProps = { product: ShopProductDto; dates?: ProductDatesDto | null }

// What is being bought (G-V6), with its lines and its price, as the booking's card at checkout.
export const ProductCard = ({ product, dates = null }: ProductCardProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const Icon = PRODUCT_KIND_ICON[product.kind]
  return (
    <BookingRow>
      <Icon />
      <Grow>
        <Typography variant="h2" component="p">
          {product.name}
        </Typography>
        {checkoutLines(product, i18n.language, t, dates).map((line) => (
          <Typography key={line} variant="caption" component="p" className="tnum">
            {line}
          </Typography>
        ))}
      </Grow>
      <Typography variant="subtitle1" component="span">
        <Figure>{money(product.priceMinor)}</Figure>
      </Typography>
    </BookingRow>
  )
}
