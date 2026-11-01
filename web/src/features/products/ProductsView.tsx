import { useTranslation } from 'react-i18next'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { Typography } from '@mui/material'

import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { isProductTab, type ProductTab, productTabPath } from 'src/components/product-tabs/productTab'
import { ProductTabs } from 'src/components/product-tabs/ProductTabs'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { DiscountCodesPanel } from './DiscountCodesPanel'
import { ProductsPanel } from './ProductsPanel'
import { ITEM_PARAM } from './useSelectedItem'

import type { ProductKind } from 'src/api/model'

const KIND_OF_TAB: Record<Exclude<ProductTab, 'codes'>, ProductKind> = {
  passes: 'pass',
  memberships: 'membership',
  vouchers: 'gift_voucher',
}

// screen-admin-products (G-V1 to G-V4): the drawn tabs by route, each a list beside its editor. On a phone the editor is
// its own view, with no title or tabs above it.
export const ProductsView = () => {
  const { t } = useTranslation()
  const { tab } = useParams()
  const [params] = useSearchParams()
  const phone = useSheetLayout()
  if (!isProductTab(tab)) return <Navigate to={productTabPath('passes')} replace />
  return (
    <PageStack>
      {!(phone && params.has(ITEM_PARAM)) && (
        <>
          <PageHeader>
            <TitleBlock>
              <Typography variant="h1">{t('products.title')}</Typography>
              {tab !== 'codes' && (
                <Typography variant="caption" component="p">
                  {t('products.caption')}
                </Typography>
              )}
            </TitleBlock>
          </PageHeader>
          <ProductTabs />
        </>
      )}
      {tab === 'codes' ? <DiscountCodesPanel /> : <ProductsPanel key={tab} kind={KIND_OF_TAB[tab]} tab={tab} />}
    </PageStack>
  )
}
