import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { usePublicSiteProducts } from 'src/api/endpoints/site/site'
import { useCentre } from 'src/centre/useCentre'
import { LoadSwap } from 'src/components/motion/LoadSwap'

import { Heading, Section } from './ActivityCards.styles'
import { ActivityTilesSkeleton } from './ActivityTilesSkeleton'
import { ProductGroup } from './ProductGroup'
import { productGroupsOf } from './productGroups'

// screen-public-home with Rezervace off (G-CM5): "Koupit" in the sport tiles' grid, in the API's order, by kind once
// there are two kinds. Nothing on sale, or a failed read: no section, as the sport tiles do.
export const ProductCards = () => {
  const { t } = useTranslation()
  const headingId = useId()
  const { documentGroup } = useCentre().offers
  const products = usePublicSiteProducts()
  if (products.isError || products.data?.length === 0) return null
  const groups = productGroupsOf(products.data ?? [])
  return (
    <Section aria-labelledby={headingId}>
      <Heading id={headingId}>{t('publicHome.products.title')}</Heading>
      <LoadSwap
        loading={products.isPending}
        skeleton={<ActivityTilesSkeleton label={t('publicHome.products.loading')} />}
      >
        {products.data && (
          <>
            {groups.map((group) => (
              <ProductGroup key={group.kind} group={group} titled={groups.length > 1} />
            ))}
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
