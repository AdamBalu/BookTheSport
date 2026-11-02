import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useProductsArchive } from 'src/api/endpoints/products/products'
import { useCentreModules } from 'src/centre/useCentre'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { AutosaveField } from 'src/components/form/AutosaveField'
import { AutosaveSwitchRow } from 'src/components/form/AutosaveSwitchRow'
import { ListSurface } from 'src/components/ListSurface.styles'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'

import { ArchiveDialog } from './ArchiveProductDialog'
import { productNameSchema, startChoiceDaysSchema } from './product.schema'
import { isOnSale, KIND_KEY } from './products.format'
import { EditorFooter, EditorTitle } from './ProductsView.styles'
import { useProductsRefresh } from './useProductWrites'

import type { ProductWrites } from './useProductWrites'
import type { ReactNode } from 'react'
import type { ProductDto } from 'src/api/model'

type ProductEditorCardProps = {
  product: ProductDto
  writes: ProductWrites
  onArchived: () => void
  children: ReactNode
}

const same = (text: string) => text

// The frame of every kind's editor: the name with "V prodeji · 41 prodaných", the kind's own fields, both sale switches,
// and the one caption with "Archivovat". Every field saves by itself: no "Uložit" (D2).
export const ProductEditorCard = ({ product, writes, onArchived, children }: ProductEditorCardProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const refresh = useProductsRefresh()
  const archive = useProductsArchive()
  const [asking, setAsking] = useState(false)
  const key = KIND_KEY[product.kind]
  const onSale = isOnSale(product)
  const fixedEnd = product.validUntilDate !== null
  const { credit, onlinePayments } = useCentreModules()
  const onlineCaption = credit || product.kind === 'gift_voucher' ? 'onlineCaption' : 'onlineCaptionNoCredit'
  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <EditorTitle>
        <Typography id={titleId} variant="h2">
          {product.name}
        </Typography>
        <StatusBadge tone={onSale ? 'done' : 'neutral'}>
          {t(onSale ? 'products.onSale' : 'products.notOnSale', {
            sold: t('products.sold', { count: product.soldCount }),
          })}
        </StatusBadge>
      </EditorTitle>
      <AutosaveField
        label={t('products.name')}
        initial={product.name}
        schema={productNameSchema}
        format={same}
        save={(name) => writes.patch(product.id, { name })}
        describe={writes.describe}
      />
      {children}
      <ListSurface>
        {onlinePayments && (
          <AutosaveSwitchRow
            label={t('products.soldOnline')}
            caption={t(`products.${key}.${onlineCaption}`)}
            initial={product.soldOnline}
            save={(soldOnline) => writes.patch(product.id, { soldOnline })}
            describe={writes.describe}
          />
        )}
        <AutosaveSwitchRow
          label={t('products.soldAtDesk')}
          caption={t(`products.${key}.deskCaption`)}
          initial={product.soldAtDesk}
          save={(soldAtDesk) => writes.patch(product.id, { soldAtDesk })}
          describe={writes.describe}
        />
        {product.kind !== 'gift_voucher' && (
          <AutosaveSwitchRow
            // A fixed end set elsewhere on the page turns it off, and the row follows.
            key={String(fixedEnd)}
            label={t('products.startChoice.label')}
            caption={(on) => t(on ? 'products.startChoice.on' : 'products.startChoice.off')}
            initial={product.startChoice}
            save={(startChoice) => writes.patch(product.id, { startChoice })}
            describe={writes.describe}
            lockedReason={fixedEnd ? t('products.startChoice.fixedEnd') : undefined}
          />
        )}
      </ListSurface>
      {product.kind !== 'gift_voucher' && product.startChoice && (
        <AutosaveField
          label={t('products.startChoice.days')}
          number={{ kind: 'whole', unit: t('products.startChoice.daysUnit') }}
          initial={String(product.startChoiceDays)}
          schema={startChoiceDaysSchema}
          format={String}
          save={(startChoiceDays) => writes.patch(product.id, { startChoiceDays })}
          describe={writes.describe}
        />
      )}
      <EditorFooter>
        <Typography variant="caption">{t('products.futureSales')}</Typography>
        <DangerTextButton
          variant="text"
          size="small"
          onClick={() => {
            setAsking(true)
          }}
        >
          {t('products.archive')}
        </DangerTextButton>
      </EditorFooter>
      <ArchiveDialog
        open={asking}
        title={t('products.archiveTitle', { name: product.name })}
        text={t('products.archiveText')}
        archived={t('products.archived', { name: product.name })}
        pending={archive.isPending}
        onConfirm={() => archive.mutateAsync({ productId: product.id }).finally(refresh)}
        onClose={() => {
          setAsking(false)
        }}
        onArchived={onArchived}
      />
    </StackCard>
  )
}
