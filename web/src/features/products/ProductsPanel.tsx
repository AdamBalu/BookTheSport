import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import { type ProductsGetAllQueryResult, useProductsGetAll } from 'src/api/endpoints/products/products'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { GiftIcon, MembershipIcon, PlusIcon, TicketIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { ListColumn } from 'src/components/SplitList.styles'

import { MembershipEditor } from './MembershipEditor'
import { NewProductDialog } from './NewProductDialog'
import { PassEditor } from './PassEditor'
import { ArchivedProducts, ProductList } from './ProductList'
import { KIND_KEY } from './products.format'
import { ProductsListSkeleton } from './ProductsListSkeleton'
import { TabLayout, TabLoadError } from './ProductsTabParts'
import { NewItemButton } from './ProductsView.styles'
import { useMembershipGroups } from './useProductChoices'
import { useSelectedItem } from './useSelectedItem'
import { VoucherEditor } from './VoucherEditor'

import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { ProductDto, ProductKind } from 'src/api/model'

const EDITORS: Record<ProductKind, (props: { product: ProductDto; onArchived: () => void }) => React.JSX.Element> = {
  pass: PassEditor,
  membership: MembershipEditor,
  gift_voucher: VoucherEditor,
}

const KIND_ICON: Record<ProductKind, ReactNode> = {
  pass: <TicketIcon />,
  membership: <MembershipIcon />,
  gift_voucher: <GiftIcon />,
}

// One tab of "Produkty": the kind's products beside the selected one's editor (G-V1, G-V2, G-V4); the archived ones
// below the list can come back.
type PanelProps = { kind: ProductKind; tab: string }

const ProductsPanelContent = ({
  kind,
  tab,
  products,
}: PanelProps & { products: UseQueryResult<ProductsGetAllQueryResult, unknown> }) => {
  const { t } = useTranslation()
  const groups = useMembershipGroups(kind === 'membership')
  const [creating, setCreating] = useState(false)
  const live = (products.data ?? []).filter((product) => product.status !== 'archived')
  const archived = (products.data ?? []).filter((product) => product.status === 'archived')
  const { phone, selected, select, clear } = useSelectedItem(live)
  const key = KIND_KEY[kind]

  if (products.isError)
    return (
      <TabLoadError
        retrying={products.isFetching}
        onRetry={() => {
          void products.refetch()
        }}
      />
    )
  if (products.isPending) return null

  const newButton = (
    <NewItemButton
      size="small"
      startIcon={<PlusIcon />}
      onClick={() => {
        setCreating(true)
      }}
    >
      {t(`products.${key}.new`)}
    </NewItemButton>
  )
  const Editor = EDITORS[kind]
  const editor = selected && <Editor key={selected.id} product={selected} onArchived={clear} />
  const list = (
    <ListColumn>
      {live.length > 0 ? (
        <>
          <ProductList products={live} selectedId={selected?.id ?? null} groups={groups} onSelect={select} />
          {newButton}
        </>
      ) : (
        <Card>
          <EmptyBlock>
            {KIND_ICON[kind]}
            <Typography variant="subtitle1">{t(`products.${key}.empty`)}</Typography>
            {newButton}
          </EmptyBlock>
        </Card>
      )}
      <ArchivedProducts products={archived} />
    </ListColumn>
  )
  return (
    <>
      <TabLayout phone={phone} list={list} editor={editor} backLabel={t(`products.tabs.${tab}`)} onBack={clear} />
      <NewProductDialog
        open={creating}
        kind={kind}
        onClose={() => {
          setCreating(false)
        }}
        onCreated={(created) => {
          select(created.id)
        }}
      />
    </>
  )
}

export const ProductsPanel = ({ kind, tab }: PanelProps) => {
  const products = useProductsGetAll({ kind, includeArchived: true })
  return (
    <LoadSwap loading={products.isPending} skeleton={<ProductsListSkeleton />}>
      <ProductsPanelContent kind={kind} tab={tab} products={products} />
    </LoadSwap>
  )
}
