import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { DayRangePicker } from 'src/components/DayRangePicker'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'

import { bandLine, bandSchema, type BandValues, quarterMinute, timeText } from './band.schema'

import type { RowValues } from './priceList.schema'

export type BandTarget = { kind: 'edit'; index: number } | { kind: 'addBand' } | { kind: 'addDaySet' }
export type Band = Pick<RowValues, 'weekdays' | 'publicHoliday' | 'startMinute' | 'endMinute'>

type BandDialogProps = {
  open: boolean
  target: BandTarget | null
  rows: readonly RowValues[]
  onApply: (band: Band, target: BandTarget) => void
  onDelete: (index: number) => void
  onClose: () => void
}

const TITLE = { edit: 'editTitle', addBand: 'addBandTitle', addDaySet: 'addDaySetTitle' } as const

const toValues = (target: BandTarget | null, rows: readonly RowValues[]): BandValues => {
  const row = target?.kind === 'edit' ? rows[target.index] : undefined
  return {
    weekdays: row?.weekdays ?? [],
    publicHoliday: row?.publicHoliday ?? false,
    from: timeText(row?.startMinute ?? null),
    to: timeText(row?.endMinute ?? null),
  }
}

// G4: "Upravit pásmo" (a tap on a row label: the days, Od–Do, Smazat pásmo), "Přidat časové pásmo" and "Přidat sadu
// dnů", the days picked in the DayRangePicker (G4-days); its line says whether the band joins an existing day set or
// starts a new one. It applies to the form only.
export const BandDialog = ({ open, target, rows, onApply, onDelete, onClose }: BandDialogProps) => {
  const { t } = useTranslation()
  const others = rows.filter((_, index) => target?.kind !== 'edit' || index !== target.index)
  const { control, handleSubmit, reset, formState } = useForm<BandValues>({
    resolver: zodResolver(bandSchema(others)),
    values: toValues(target, rows),
  })
  const kind = target?.kind ?? 'addDaySet'
  const edited = target?.kind === 'edit' ? (rows[target.index] ?? null) : null
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    if (!target) return
    const startMinute = quarterMinute(values.from) ?? 0
    const endMinute = quarterMinute(values.to) ?? 0
    onApply({ weekdays: values.weekdays, publicHoliday: values.publicHoliday, startMinute, endMinute }, target)
    close()
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(`priceLists.band.${TITLE[kind]}`)}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(kind === 'edit' ? 'priceLists.band.apply' : 'priceLists.band.add')}
      submitting={false}
      width={mockupTokens.priceLists.bandDialogWidth}
      extraAction={
        target?.kind === 'edit' && (
          <DangerTextButton
            variant="text"
            size="small"
            onClick={() => {
              onDelete(target.index)
              close()
            }}
          >
            {t('priceLists.band.delete')}
          </DangerTextButton>
        )
      }
    >
      <Controller
        control={control}
        name="weekdays"
        render={({ field, fieldState }) => (
          <Controller
            control={control}
            name="publicHoliday"
            render={({ field: holiday }) => (
              <DayRangePicker
                label={t('priceLists.band.days')}
                value={{ weekdays: field.value, publicHoliday: holiday.value }}
                onChange={(next) => {
                  field.onChange(next.weekdays)
                  holiday.onChange(next.publicHoliday)
                }}
                describe={(selection) => bandLine(selection, edited, rows, t)}
                error={fieldState.error?.message && t(fieldState.error.message)}
              />
            )}
          />
        )}
      />
      <Grid2>
        <FormTextField
          control={control}
          name="from"
          label={t('priceLists.band.from')}
          invalid={formState.errors.to?.message === 'priceLists.band.overlap'}
          inputMode="numeric"
          placeholder={t('priceLists.grid.noPrice')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="to"
          label={t('priceLists.band.to')}
          inputMode="numeric"
          placeholder={t('priceLists.grid.noPrice')}
          autoComplete="off"
          onSurface
        />
      </Grid2>
      <Typography variant="caption" component="p">
        {t(kind === 'edit' ? 'priceLists.band.noteEdit' : 'priceLists.band.note')}
      </Typography>
    </AppDialog>
  )
}
