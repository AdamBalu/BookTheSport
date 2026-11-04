import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { PRODUCT_CHECKOUT_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'

import { StaticTile, Tile, TileEnd, TileIcon, TileName, TileText } from './ActivityCards.styles'
import { productTileCaption } from './productTile.format'

import type { PublicProductDto } from 'src/api/model'

type ProductTileProps = { product: PublicProductDto; infoId: string; wide: boolean; roomy: boolean }

// A product sold online opens its checkout, where a guest signs in first; the desk's has no link (G-CM5).
export const ProductTile = ({ product, infoId, wide, roomy }: ProductTileProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const Icon = PRODUCT_KIND_ICON[product.kind]
  const icon = (
    <TileIcon muted={false} roomy={roomy}>
      <Icon />
    </TileIcon>
  )
  const text = (caption: string) => (
    <TileText id={infoId}>
      <TileName>{product.name}</TileName>
      {caption && (
        <Typography variant="caption" component="span">
          {caption}
        </Typography>
      )}
    </TileText>
  )
  if (!product.onlinePurchase)
    return (
      <StaticTile wide={wide}>
        {icon}
        {text(t('publicHome.products.atDesk'))}
        <TileEnd>{money(product.priceMinor)}</TileEnd>
      </StaticTile>
    )
  return (
    <Tile
      wide={wide}
      to={generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: product.id })}
      aria-label={t('publicHome.products.buy', { name: product.name })}
      aria-describedby={infoId}
    >
      {icon}
      {text(productTileCaption(product, i18n.language, t))}
      <TileEnd>
        {money(product.priceMinor)}
        <ChevronRightIcon />
      </TileEnd>
    </Tile>
  )
}
