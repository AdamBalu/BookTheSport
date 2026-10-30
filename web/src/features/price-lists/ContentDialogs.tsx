import { type Band, BandDialog, type BandTarget } from './BandDialog'
import { sortRows } from './priceList.schema'
import { SurchargeDialog } from './SurchargeDialog'

import type { PriceListValues, SurchargeValues } from './priceList.schema'
import type { UseFormSetValue } from 'react-hook-form'
import type { CourtSurface, ResourceDto } from 'src/api/model'

type ContentDialogsProps = {
  band: BandTarget | null
  surcharge: { open: boolean; item: SurchargeValues | null; close: () => void }
  values: PriceListValues
  setValue: UseFormSetValue<PriceListValues>
  courts: readonly ResourceDto[]
  surfaces: readonly CourtSurface[]
  onBandClose: () => void
}

// The band (G4) and surcharge (G5) dialogs over the list form: they change its rows (kept in day-set order, a new
// band with empty cells) and surcharges, never the api.
export const ContentDialogs = ({
  band,
  surcharge,
  values,
  setValue,
  courts,
  surfaces,
  onBandClose,
}: ContentDialogsProps) => {
  const setRows = (rows: PriceListValues['rows']) => {
    setValue('rows', sortRows(rows), { shouldDirty: true })
  }
  const setSurcharges = (surcharges: SurchargeValues[]) => {
    setValue('surcharges', surcharges, { shouldDirty: true })
  }
  const applyBand = (next: Band, target: BandTarget) => {
    setRows(
      target.kind === 'edit'
        ? values.rows.map((row, index) => (index === target.index ? { ...row, ...next } : row))
        : [...values.rows, { ...next, key: crypto.randomUUID(), cells: {} }],
    )
  }
  return (
    <>
      <BandDialog
        open={band !== null}
        target={band}
        rows={values.rows}
        onApply={applyBand}
        onDelete={(index) => {
          setRows(values.rows.filter((_, at) => at !== index))
        }}
        onClose={onBandClose}
      />
      <SurchargeDialog
        open={surcharge.open}
        surcharge={surcharge.item}
        courts={courts}
        surfaces={surfaces}
        onApply={(next) => {
          const exists = values.surcharges.some((entry) => entry.key === next.key)
          setSurcharges(
            exists
              ? values.surcharges.map((entry) => (entry.key === next.key ? next : entry))
              : [...values.surcharges, next],
          )
        }}
        onDelete={(key) => {
          setSurcharges(values.surcharges.filter((entry) => entry.key !== key))
        }}
        onClose={surcharge.close}
      />
    </>
  )
}
