import { useTranslation } from 'react-i18next'

import { ProductEditorCard } from './ProductEditorCard'
import { PriceField } from './ProductFields'
import { EditorGrid } from './ProductsView.styles'
import { useProductWrites } from './useProductWrites'
import { ValidityField } from './ValidityField'

import type { ProductDto } from 'src/api/model'

// G-V2: one fixed value per product, equal to its price (D1), and no VAT field: VAT follows at redemption.
export const VoucherEditor = ({ product, onArchived }: { product: ProductDto; onArchived: () => void }) => {
  const { t } = useTranslation()
  const writes = useProductWrites()
  return (
    <ProductEditorCard product={product} writes={writes} onArchived={onArchived}>
      <EditorGrid>
        <PriceField
          product={product}
          writes={writes}
          label={t('products.voucher.value')}
          hint={t('products.voucher.valueHint')}
        />
        <ValidityField product={product} writes={writes} />
      </EditorGrid>
    </ProductEditorCard>
  )
}
