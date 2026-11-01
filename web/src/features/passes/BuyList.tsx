import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { PRODUCT_CHECKOUT_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { Grid2 } from 'src/components/Grid2'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'

import { buyCaption } from './passes.format'
import { BuyCard, DeskCard, DeskRow, Group, RowFigure, RowText } from './PassesView.styles'

import type { ShopProductDto } from 'src/api/model'

type EntryProps = { product: ShopProductDto; caption: string }

const EntryText = ({ product, caption }: EntryProps) => (
  <RowText>
    <Typography component="p">{product.name}</Typography>
    <Typography variant="caption" component="p">
      {caption}
    </Typography>
  </RowText>
)

const CardText = ({ product, caption }: EntryProps) => {
  const money = useMoney()
  return (
    <>
      <Typography variant="subtitle1" component="p">
        {product.name}
      </Typography>
      <Typography variant="caption" component="p">
        {caption}
      </Typography>
      <Typography variant="h2" component="p" className="tnum">
        {money(product.priceMinor)}
      </Typography>
    </>
  )
}

type BuyListProps = { products: readonly ShopProductDto[]; atDesk: readonly ShopProductDto[]; locked: boolean }

// "Koupit" (G-V5, G-V6): rows on the phone, cards on the desktop, each opening the product's checkout. Where the centre
// takes no online payment, what the desk sells, to read; so too what is on sale while money is owed (`locked`). Nothing to
// buy: no block at all.
export const BuyList = ({ products, atDesk, locked }: BuyListProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  if (products.length === 0 && atDesk.length === 0) return null
  const to = (productId: string) => generatePath(PRODUCT_CHECKOUT_ROUTE, { productId })
  const captionOf = (product: ShopProductDto) => buyCaption(product, i18n.language, t)
  const open = locked ? [] : products
  const toRead = [
    ...(locked ? products.map((product) => ({ product, caption: captionOf(product) })) : []),
    ...atDesk.map((product) => ({ product, caption: t('passes.buy.atDesk') })),
  ]
  return (
    <Group>
      <Typography variant="groupLabel" component="h2">
        {t('passes.buy.title')}
      </Typography>
      {desktop ? (
        <Grid2>
          {open.map((product) => {
            const Icon = PRODUCT_KIND_ICON[product.kind]
            return (
              <BuyCard key={product.id} to={to(product.id)}>
                <Icon />
                <CardText product={product} caption={captionOf(product)} />
              </BuyCard>
            )
          })}
          {toRead.map(({ product, caption }) => {
            const Icon = PRODUCT_KIND_ICON[product.kind]
            return (
              <DeskCard key={product.id}>
                <Icon />
                <CardText product={product} caption={caption} />
              </DeskCard>
            )
          })}
        </Grid2>
      ) : (
        <ListSurface>
          {open.map((product) => {
            const Icon = PRODUCT_KIND_ICON[product.kind]
            return (
              <ListRowLink key={product.id} to={to(product.id)}>
                <Icon />
                <EntryText product={product} caption={captionOf(product)} />
                <RowFigure>{money(product.priceMinor)}</RowFigure>
                <ChevronRightIcon />
              </ListRowLink>
            )
          })}
          {toRead.map(({ product, caption }) => {
            const Icon = PRODUCT_KIND_ICON[product.kind]
            return (
              <DeskRow key={product.id}>
                <Icon />
                <EntryText product={product} caption={caption} />
                <RowFigure>{money(product.priceMinor)}</RowFigure>
              </DeskRow>
            )
          })}
        </ListSurface>
      )}
    </Group>
  )
}
