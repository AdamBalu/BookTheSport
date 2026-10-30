import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { Grid2 } from 'src/components/Grid2'
import { AppSelect } from 'src/components/select/AppSelect'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { formatMinute } from 'src/utils/localTime'

import { type Slot, slotText } from './preview.format'
import { SlotFields } from './PriceListsView.styles'

import type { ActivityDto, ResourceDto } from 'src/api/model'

const MINUTES_PER_DAY = 1440

type PreviewSlotPopoverProps = {
  slot: Slot
  activity: ActivityDto
  courts: readonly ResourceDto[]
  onChange: (slot: Partial<Slot>) => void
}

// G7 "Termín": the previewed slot as one field; its popover sets Datum, Začátek (the sport's slots), Délka (the
// offered lengths) and Kurt (the courts the list applies to).
export const PreviewSlotPopover = ({ slot, activity, courts, onChange }: PreviewSlotPopoverProps) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const label = t('priceLists.preview.slot')
  const court = courts.find((entry) => entry.id === slot.resourceId)
  const text = slotText(slot, court?.name ?? '', i18n.language, t)
  const starts = Array.from(
    { length: MINUTES_PER_DAY / activity.slotMinutes },
    (_, index) => index * activity.slotMinutes,
  )
  const lengths = activity.offeredMinutes.length > 0 ? activity.offeredMinutes : [activity.minMinutes]
  return (
    <FieldFrame label={label}>
      <SurfaceTrigger
        aria-haspopup="dialog"
        aria-label={t('components.select.trigger', { label, value: text })}
        expanded={anchorEl !== null}
        field
        onSurface
        text={text}
        onClick={(event) => {
          setAnchorEl(event.currentTarget)
        }}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={() => {
          setAnchorEl(null)
        }}
        title={label}
      >
        <SlotFields style={anchorEl ? { width: anchorEl.offsetWidth } : undefined}>
          <DatePickerField
            label={t('priceLists.preview.date')}
            value={slot.date}
            timezone={timezone}
            onSurface
            onChange={(date) => {
              onChange({ date })
            }}
          />
          <Grid2>
            <FieldFrame label={t('priceLists.preview.start')}>
              <AppSelect
                field
                onSurface
                label={t('priceLists.preview.start')}
                sheetTitle={t('priceLists.preview.start')}
                value={String(slot.startMinute)}
                options={starts.map((minute) => ({ value: String(minute), label: formatMinute(minute) }))}
                onChange={(minute) => {
                  onChange({ startMinute: Number(minute) })
                }}
              />
            </FieldFrame>
            <FieldFrame label={t('priceLists.preview.length')}>
              <AppSelect
                field
                onSurface
                label={t('priceLists.preview.length')}
                sheetTitle={t('priceLists.preview.length')}
                value={String(slot.minutes)}
                options={lengths.map((minutes) => ({
                  value: String(minutes),
                  label: t('priceLists.preview.minutes', { count: minutes }),
                }))}
                onChange={(minutes) => {
                  onChange({ minutes: Number(minutes) })
                }}
              />
            </FieldFrame>
          </Grid2>
          <FieldFrame label={t('priceLists.preview.court')}>
            <AppSelect
              field
              onSurface
              label={t('priceLists.preview.court')}
              sheetTitle={t('priceLists.preview.court')}
              value={slot.resourceId}
              options={courts.map((entry) => ({ value: entry.id, label: entry.name }))}
              onChange={(resourceId) => {
                onChange({ resourceId })
              }}
            />
          </FieldFrame>
        </SlotFields>
      </ResponsiveSurface>
    </FieldFrame>
  )
}
