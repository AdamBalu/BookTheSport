import { useTranslation } from 'react-i18next'

import { productsCreateBodyPriceMinorMax } from 'src/api/zod/products/products.zod'
import { useMoney } from 'src/centre/useMoney'

import type { PriceCopy } from './product.schema'
import type { ProductKind } from 'src/api/model'

// A gift voucher's price is its value, and its field says so; the limit carries the centre's currency.
export const usePriceCopy = (kind: ProductKind): PriceCopy => {
  const { t } = useTranslation()
  const money = useMoney()
  const limit = money(productsCreateBodyPriceMinorMax)
  return kind === 'gift_voucher'
    ? {
        empty: 'products.voucher.valueRequired',
        malformed: 'products.voucher.valueInvalid',
        zero: 'products.voucher.valueZero',
        tooLarge: t('products.voucher.valueTooLarge', { limit }),
      }
    : {
        empty: 'products.priceRequired',
        malformed: 'products.priceInvalid',
        zero: 'products.priceZero',
        tooLarge: t('products.priceTooLarge', { limit }),
      }
}
