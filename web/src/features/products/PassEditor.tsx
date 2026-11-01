import { useTranslation } from 'react-i18next'

import { PassItemsEditor } from './PassItemsEditor'
import { ProductEditorCard } from './ProductEditorCard'
import { PriceField, VatField } from './ProductFields'
import { EditorGrid } from './ProductsView.styles'
import { useProductWrites } from './useProductWrites'
import { ValidityField } from './ValidityField'

import type { ProductDto } from 'src/api/model'

// G-V4: a pass's services and uses, its validity, price and VAT.
export const PassEditor = ({ product, onArchived }: { product: ProductDto; onArchived: () => void }) => {
  const { t } = useTranslation()
  const writes = useProductWrites()
  return (
    <ProductEditorCard product={product} writes={writes} onArchived={onArchived}>
      <PassItemsEditor product={product} writes={writes} />
      <EditorGrid>
        <ValidityField product={product} writes={writes} wholeRow />
        <PriceField product={product} writes={writes} label={t('products.price')} />
        <VatField product={product} writes={writes} />
      </EditorGrid>
    </ProductEditorCard>
  )
}
