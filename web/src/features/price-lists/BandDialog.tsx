import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { formatDaySet } from 'src/utils/daySet'

import { bandSchema, type BandValues, daySetKey, quarterMinute, timeText } from './band.schema'
import { DayChipsField } from './DayChipsField'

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

const daySetsOf = (rows: readonly RowValues[]) => [
  ...new Map(
    rows.map((row) => [daySetKey(row), { weekdays: row.weekdays, publicHoliday: row.publicHoliday }]),
  ).entries(),
]

const toValues = (target: BandTarget | null, rows: readonly RowValues[]): BandValues => {
  const row = target?.kind === 'edit' ? rows[target.index] : undefined
  const [first] = daySetsOf(rows)
  const days = row ?? (target?.kind === 'addBand' ? first?.[1] : undefined)
  return {
    daySet: first?.[0] ?? '',
    weekdays: days?.weekdays ?? [],
    publicHoliday: days?.publicHoliday ?? false,
    from: timeText(row?.startMinute ?? null),
    to: timeText(row?.endMinute ?? null),
  }
}

// G4: "Upravit pásmo" (a tap on a row label: the days, Od–Do, Smazat pásmo), "Přidat sadu dnů" (new days and their
// first band) and "Přidat časové pásmo" (another band of an existing day set, picked in "Sada dnů"). It applies to
// the form only.
export const BandDialog = ({ open, target, rows, onApply, onDelete, onClose }: BandDialogProps) => {
  const { t } = useTranslation()
  const daySets = daySetsOf(rows)
  const others = rows.filter((_, index) => target?.kind !== 'edit' || index !== target.index)
  const { control, handleSubmit, reset, setValue } = useForm<BandValues>({
    resolver: zodResolver(bandSchema(others)),
    values: toValues(target, rows),
  })
  const kind = target?.kind ?? 'addDaySet'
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
      {kind === 'addBand' ? (
        <FormSelectField
          control={control}
          name="daySet"
          label={t('priceLists.band.daySet')}
          options={daySets.map(([key, days]) => ({
            value: key,
            label: formatDaySet(days.weekdays, days.publicHoliday, t),
          }))}
          onChange={(key) => {
            const days = new Map(daySets).get(key)
            if (!days) return
            setValue('weekdays', days.weekdays)
            setValue('publicHoliday', days.publicHoliday)
          }}
          onSurface
        />
      ) : (
        <DayChipsField control={control} weekdays="weekdays" publicHoliday="publicHoliday" />
      )}
      <Grid2>
        <FormTextField
          control={control}
          name="from"
          label={t('priceLists.band.from')}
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
