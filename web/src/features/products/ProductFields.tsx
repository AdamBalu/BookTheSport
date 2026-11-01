import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { AutosaveField } from 'src/components/form/AutosaveField'
import { AutosaveSelect } from 'src/components/form/AutosaveSelect'
import { currencySymbol } from 'src/utils/money'

import { productPriceSchema } from './product.schema'
import { moneyFieldText } from './products.format'
import { usePriceCopy } from './usePriceCopy'
import { useVatOptions } from './useProductChoices'

import type { ProductWrites } from './useProductWrites'
import type { ProductDto } from 'src/api/model'

type ProductFieldProps = { product: ProductDto; writes: ProductWrites }

// "Cena", or on a voucher "Hodnota" with its hint: a number with the currency inside the field.
export const PriceField = ({ product, writes, label, hint }: ProductFieldProps & { label: string; hint?: string }) => {
  const { i18n } = useTranslation()
  const { currency } = useCentre()
  const priceCopy = usePriceCopy(product.kind)
  return (
    <AutosaveField
      label={label}
      hint={hint}
      number={{ kind: 'decimal', unit: currencySymbol(currency, i18n.language) }}
      initial={moneyFieldText(product.priceMinor, i18n.language)}
      schema={productPriceSchema(priceCopy)}
      format={(minor) => moneyFieldText(minor, i18n.language)}
      save={(priceMinor) => writes.patch(product.id, { priceMinor })}
      describe={writes.describe}
    />
  )
}

export const VatField = ({ product, writes }: ProductFieldProps) => {
  const { t } = useTranslation()
  const options = useVatOptions()
  return (
    <AutosaveSelect
      label={t('products.vat')}
      initial={String(product.vatRateBp)}
      options={options}
      save={(rate) => writes.patch(product.id, { vatRateBp: Number(rate) })}
      describe={writes.describe}
    />
  )
}
