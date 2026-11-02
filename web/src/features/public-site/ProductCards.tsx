import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { usePublicSiteProducts } from 'src/api/endpoints/site/site'
import { PRODUCT_CHECKOUT_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'

import {
  Heading,
  Section,
  StaticTile,
  Tile,
  TileEnd,
  TileIcon,
  TileName,
  Tiles,
  TileText,
} from './ActivityCards.styles'
import { activityTileLayout } from './activityTile.layout'
import { ActivityTilesSkeleton } from './ActivityTilesSkeleton'
import { productTileCaption } from './productTile.format'

import type { PublicProductDto } from 'src/api/model'

type ProductTileProps = { product: PublicProductDto; infoId: string; wide: boolean; roomy: boolean }

const ProductTile = ({ product, infoId, wide, roomy }: ProductTileProps) => {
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

// screen-public-home with Rezervace off (G-CM5): "Koupit" in the sport tiles' grid, in the API's order. A product sold
// online opens its checkout, where a guest signs in first; the desk's has no link. Nothing on sale, or a failed read: no
// section, as the sport tiles do.
export const ProductCards = () => {
  const { t } = useTranslation()
  const headingId = useId()
  const { documentGroup } = useCentre().offers
  const products = usePublicSiteProducts()
  if (products.isError || products.data?.length === 0) return null
  return (
    <Section aria-labelledby={headingId}>
      <Heading id={headingId}>{t('publicHome.products.title')}</Heading>
      <LoadSwap
        loading={products.isPending}
        skeleton={<ActivityTilesSkeleton label={t('publicHome.products.loading')} />}
      >
        {products.data && (
          <>
            <Tiles>
              {products.data.map((product, index, all) => {
                const { wide, roomy } = activityTileLayout(index, all.length)
                return (
                  <ProductTile
                    key={product.id}
                    product={product}
                    infoId={`${headingId}-${product.id}`}
                    wide={wide}
                    roomy={roomy}
                  />
                )
              })}
            </Tiles>
            {documentGroup && (
              <Typography variant="caption" component="p">
                {t('publicHome.student')}
              </Typography>
            )}
          </>
        )}
      </LoadSwap>
    </Section>
  )
}
