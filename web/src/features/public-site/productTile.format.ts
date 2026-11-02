import { formatLocalDate } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type { PublicProductDto } from 'src/api/model'

const validity = ({ validityMonths, validUntilDate }: PublicProductDto, language: string, t: TFunction) => {
  if (validUntilDate !== null)
    return t('passes.buy.validUntil', { date: formatLocalDate(validUntilDate, language, true) })
  return validityMonths === null ? null : t('publicHome.products.validity', { count: validityMonths })
}

// A tile's one line (G-CM5): "10 vstupů · platí 6 měsíců", "Členství na 1 měsíc".
export const productTileCaption = (product: PublicProductDto, language: string, t: TFunction) => {
  if (product.kind === 'membership')
    return product.periodMonths === null ? '' : t('publicHome.products.membership', { count: product.periodMonths })
  const lasts = validity(product, language, t)
  if (product.kind === 'gift_voucher') return lasts ?? ''
  const count = product.items.reduce((sum, item) => sum + item.uses, 0)
  return [t('publicHome.products.uses', { count }), lasts].filter((part) => part !== null).join(' · ')
}
