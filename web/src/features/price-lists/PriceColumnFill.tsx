import { useState } from 'react'
import { type Control, useForm, type UseFormSetValue, useFormState } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { FormTextField } from 'src/components/form/FormTextField'
import { ChevronDownIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'

import { columnFillReach, columnFillSchema, type ColumnFillValues, fillColumn } from './columnFill'
import { ColumnFillFields, ColumnFillTrigger } from './PriceListsView.styles'

import type { PriceListValues, RowValues } from './priceList.schema'
import type { CustomerGroupDto } from 'src/api/model'

type PriceColumnFillProps = {
  control: Control<PriceListValues>
  setValue: UseFormSetValue<PriceListValues>
  rows: readonly RowValues[]
  group: CustomerGroupDto
  defaultGroup: CustomerGroupDto
  disabled: boolean
}

// G-PF "Vyplnit sloupec": a group's column header, plain text until hover or focus. It writes the column once from the
// default group's prices into the list form, as ordinary prices; prices already in the column are replaced, and the
// popover says how many before the admin confirms.
export const PriceColumnFill = ({ control, setValue, rows, group, defaultGroup, disabled }: PriceColumnFillProps) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const { isSubmitted } = useFormState({ control })
  const form = useForm<ColumnFillValues>({
    resolver: zodResolver(columnFillSchema),
    defaultValues: { percent: '' },
  })
  const title = t('priceLists.fill.title', { group: group.name })
  const reach = columnFillReach(rows, defaultGroup.id, group.id)
  const close = () => {
    setAnchorEl(null)
  }
  const onSubmit = form.handleSubmit(({ percent }) => {
    const filled = fillColumn(rows, {
      sourceId: defaultGroup.id,
      groupId: group.id,
      percent: Number(percent),
      currency,
      locale: i18n.language,
    })
    setValue('rows', filled, { shouldDirty: true, shouldValidate: isSubmitted })
    close()
  })
  return (
    <>
      <ColumnFillTrigger
        aria-haspopup="dialog"
        aria-expanded={anchorEl !== null}
        aria-label={title}
        disabled={disabled}
        onClick={(event) => {
          form.reset()
          setAnchorEl(event.currentTarget)
        }}
      >
        <ChevronDownIcon />
        {group.name}
      </ColumnFillTrigger>
      <ResponsiveSurface open={anchorEl !== null} anchorEl={anchorEl} onClose={close} title={title} inset>
        <ColumnFillFields noValidate onSubmit={(event) => void onSubmit(event)}>
          <FormTextField
            control={form.control}
            name="percent"
            label={t('priceLists.fill.percent', { group: defaultGroup.name })}
            inputMode="numeric"
            autoComplete="off"
            unit={t('priceLists.fill.unit')}
            onSurface
          />
          {reach.rows === 0 && (
            <Typography variant="caption" component="p">
              {t('priceLists.fill.nothing', { group: defaultGroup.name })}
            </Typography>
          )}
          {reach.replaced > 0 && (
            <Typography variant="caption" component="p">
              {t('priceLists.fill.replaces', { replaced: reach.replaced })}
            </Typography>
          )}
          <Button type="submit" size="small" fullWidth disabled={reach.rows === 0}>
            {t('priceLists.fill.submit')}
          </Button>
        </ColumnFillFields>
      </ResponsiveSurface>
    </>
  )
}
