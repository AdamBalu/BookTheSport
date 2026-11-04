import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DisclosureButton } from 'src/components/DisclosureButton'
import { ChevronDownIcon } from 'src/components/icons/icons'

import { Tiles } from './ActivityCards.styles'
import { activityTileLayout } from './activityTile.layout'
import { Group, GroupHeading } from './ProductGroup.styles'
import { type ProductGroupOf, PRODUCTS_SHOWN } from './productGroups'
import { ProductTile } from './ProductTile'

type ProductGroupProps = { group: ProductGroupOf; titled: boolean }

// One kind of what the centre sells: its first tiles, the rest behind "Zobrazit všechny (N)" (owner 2026-11-04).
export const ProductGroup = ({ group, titled }: ProductGroupProps) => {
  const { t } = useTranslation()
  const headingId = useId()
  const tilesId = useId()
  const [open, setOpen] = useState(false)
  const folds = group.products.length > PRODUCTS_SHOWN
  const shown = open || !folds ? group.products : group.products.slice(0, PRODUCTS_SHOWN)
  return (
    <Group aria-labelledby={titled ? headingId : undefined}>
      {titled && <GroupHeading id={headingId}>{t(`publicHome.products.kinds.${group.kind}`)}</GroupHeading>}
      <Tiles id={tilesId}>
        {shown.map((product, index, all) => {
          const { wide, roomy } = activityTileLayout(index, all.length)
          return (
            <ProductTile
              key={product.id}
              product={product}
              infoId={`${tilesId}-${product.id}`}
              wide={wide}
              roomy={roomy}
            />
          )
        })}
      </Tiles>
      {folds && (
        <DisclosureButton
          variant="text"
          size="small"
          aria-expanded={open}
          aria-controls={tilesId}
          endIcon={<ChevronDownIcon />}
          onClick={() => {
            setOpen((current) => !current)
          }}
        >
          {open
            ? t('publicHome.products.showFewer')
            : t('publicHome.products.showAll', { count: group.products.length })}
        </DisclosureButton>
      )}
    </Group>
  )
}
