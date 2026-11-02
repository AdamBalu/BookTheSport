import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { productsCreateBodyItemsMax } from 'src/api/zod/products/products.zod'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { type FieldSaveState, IDLE, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { LabelLine } from 'src/components/form/FormTextField.styles'
import { PlusIcon } from 'src/components/icons/icons'

import { PassItemRow } from './PassItemRow'
import { completeItems, itemRowsOf, type ItemRowValues, usesOf } from './product.schema'
import { AddItemRow, ItemsColumn } from './ProductsView.styles'
import { useProductActivities } from './useProductChoices'

import type { ProductWrites } from './useProductWrites'
import type { ProductDto, ProductItemInputDto } from 'src/api/model'

// "Služby a počet vstupů" (G-V4): the whole list saves as one once every row is finished, so a new row waits for its
// service and its count. The status stands where the list was last edited; a removed row leaves it at the heading.
export const PassItemsEditor = ({ product, writes }: { product: ProductDto; writes: ProductWrites }) => {
  const { t } = useTranslation()
  const headingId = useId()
  const activities = useProductActivities()
  const { reservations } = useCentreModules()
  const [rows, setRows] = useState(() => itemRowsOf(product.items))
  const [edited, setEdited] = useState<string | null>(null)
  const autosave = useFieldAutosave<ProductItemInputDto[] | null>({
    initial: completeItems(itemRowsOf(product.items)),
    save: (items) => (items ? writes.replaceItems(product.id, items) : Promise.resolve()),
    describe: writes.describe,
  })
  const apply = (next: ItemRowValues[], at: string | null) => {
    setRows(next)
    setEdited(at)
    const items = completeItems(next)
    if (items) autosave.commit(items)
  }
  const change = (key: string, fields: Partial<ItemRowValues>) =>
    rows.map((row) => (row.key === key ? { ...row, ...fields } : row))
  const addRow = () => {
    setRows([...rows, { key: crypto.randomUUID(), activityId: null, uses: '' }])
    setEdited(null)
  }
  const refused = (row: ItemRowValues) => row.key === edited && usesOf(row.uses) === null && row.activityId !== null
  const statusOf = (row: ItemRowValues): FieldSaveState => {
    if (refused(row)) return { state: 'error', error: { message: t('products.items.usesInvalid'), action: 'fix' } }
    return row.key === edited ? autosave.status : IDLE
  }
  const optionsFor = (row: ItemRowValues) => {
    const taken = new Set(rows.filter((other) => other.key !== row.key).map((other) => other.activityId))
    const named = product.items
      .filter((item) => item.activityId === row.activityId)
      .map((item) => ({ value: item.activityId, label: item.activityName }))
    const live = activities
      .filter((activity) => !taken.has(activity.id))
      .map((activity) => ({ value: activity.id, label: activity.name }))
    return live.some((option) => option.value === row.activityId) ? live : [...named, ...live]
  }
  return (
    <ItemsColumn role="group" aria-labelledby={headingId}>
      <LabelLine>
        <Typography id={headingId} variant="subtitle1" component="p">
          {t('products.items.title')}
        </Typography>
        <FieldSaveStatus
          place="title"
          status={edited === null ? autosave.status : IDLE}
          onAction={() => {
            runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => undefined })
          }}
        />
      </LabelLine>
      {rows.map((row) => (
        <PassItemRow
          key={row.key}
          row={row}
          options={optionsFor(row)}
          status={statusOf(row)}
          invalid={refused(row)}
          removable={rows.length > 1}
          onRetry={autosave.retry}
          onPick={(activityId) => {
            apply(change(row.key, { activityId }), usesOf(row.uses) === null ? null : row.key)
          }}
          onUses={(uses) => {
            setRows(change(row.key, { uses }))
          }}
          onCommit={() => {
            apply(rows, row.key)
          }}
          onRemove={() => {
            apply(
              rows.filter((other) => other.key !== row.key),
              null,
            )
          }}
        />
      ))}
      <AddItemRow>
        {rows.length < productsCreateBodyItemsMax && (
          <Button variant="text" size="small" startIcon={<PlusIcon />} onClick={addRow}>
            {t('products.items.add')}
          </Button>
        )}
        {reservations && <Typography variant="caption">{t('products.items.caption')}</Typography>}
      </AddItemRow>
    </ItemsColumn>
  )
}
