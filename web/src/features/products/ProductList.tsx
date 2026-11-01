import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useProductsRestore } from 'src/api/endpoints/products/products'
import { useCentre } from 'src/centre/useCentre'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { Button } from 'src/components/Button'
import { HiddenInput } from 'src/components/form/SelectableCard.styles'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { Price, RowText, SelectRow } from 'src/components/SplitList.styles'
import { errorMessageKey } from 'src/utils/apiError'
import { formatMoney } from 'src/utils/money'

import { archivedCaption, productCaption } from './products.format'
import { useProductsRefresh } from './useProductWrites'

import type { CustomerGroupDto, ProductDto } from 'src/api/model'

type ProductListProps = {
  products: readonly ProductDto[]
  selectedId: string | null
  groups: readonly CustomerGroupDto[]
  onSelect: (productId: string) => void
}

// Mockup .list[data-select-group="single"]: one product chosen at a time, with what it holds and its price.
export const ProductList = ({ products, selectedId, groups, onSelect }: ProductListProps) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const groupName = (product: ProductDto) => groups.find((group) => group.id === product.grantsGroupId)?.name
  return (
    <ListSurface role="radiogroup" aria-label={t('products.title')}>
      {products.map((product) => (
        <SelectRow key={product.id}>
          <HiddenInput
            type="radio"
            name="product"
            value={product.id}
            checked={product.id === selectedId}
            onChange={() => {
              onSelect(product.id)
            }}
          />
          <RowText>
            <Typography variant="subtitle1" component="span" noWrap>
              {product.name}
            </Typography>
            <Typography variant="caption">{productCaption(product, groupName(product), i18n.language, t)}</Typography>
          </RowText>
          <Price>{formatMoney(product.priceMinor, currency, i18n.language)}</Price>
        </SelectRow>
      ))}
    </ListSurface>
  )
}

// "Archivované (N)": an archived product can come back; what it sold runs its course.
export const ArchivedProducts = ({ products }: { products: readonly ProductDto[] }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useProductsRefresh()
  const restore = useProductsRestore()
  return (
    <ArchivedTail count={products.length}>
      {products.map((product) => (
        <ListRow key={product.id}>
          <RowText>
            <Typography variant="subtitle1" component="span" color="textSecondary" noWrap>
              {product.name}
            </Typography>
            <Typography variant="caption">{archivedCaption(product, t)}</Typography>
          </RowText>
          <Button
            variant="text"
            size="small"
            aria-label={t('products.restoreLabel', { name: product.name })}
            loading={restore.isPending && restore.variables.productId === product.id}
            onClick={() => {
              restore.mutate(
                { productId: product.id },
                {
                  onSuccess: (saved) => {
                    enqueueSnackbar(t('products.restored', { name: saved.name }), { variant: 'success' })
                  },
                  onError: (error) => {
                    enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
                  },
                  onSettled: refresh,
                },
              )
            }}
          >
            {t('products.restore')}
          </Button>
        </ListRow>
      ))}
    </ArchivedTail>
  )
}
