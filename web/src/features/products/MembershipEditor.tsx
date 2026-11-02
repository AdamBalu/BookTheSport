import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AutosaveField } from 'src/components/form/AutosaveField'
import { AutosaveFrame } from 'src/components/form/AutosaveFrame'
import { AutosaveSelect } from 'src/components/form/AutosaveSelect'
import { AppSelect } from 'src/components/select/AppSelect'

import { freeHoursSchema, horizonSchema, periodSchema } from './product.schema'
import { ProductEditorCard } from './ProductEditorCard'
import { PriceField, VatField } from './ProductFields'
import { hoursFieldText } from './products.format'
import { EditorGrid, WholeRow } from './ProductsView.styles'
import { useMembershipGroups, useProductActivities } from './useProductChoices'
import { useProductWrites } from './useProductWrites'

import type { ProductDto } from 'src/api/model'

const NO_FREE_TIME = 'none'

const FreeTimeFields = ({ product, writes }: { product: ProductDto; writes: ReturnType<typeof useProductWrites> }) => {
  const { t, i18n } = useTranslation()
  const activities = useProductActivities()
  const [activityId, setActivityId] = useState(product.freeTimeActivityId ?? NO_FREE_TIME)
  const [minutes, setMinutes] = useState(product.freeMinutesPerPeriod)
  // The two go together: a half is 400 PRODUCT_INVALID, so an activity with no hours yet saves nothing.
  const pair = useFieldAutosave<{ activityId: string; minutes: number } | null>({
    initial:
      product.freeTimeActivityId !== null && product.freeMinutesPerPeriod !== null
        ? { activityId: product.freeTimeActivityId, minutes: product.freeMinutesPerPeriod }
        : null,
    save: (value) =>
      writes.patch(product.id, {
        freeTimeActivityId: value?.activityId ?? null,
        freeMinutesPerPeriod: value?.minutes ?? null,
      }),
    describe: writes.describe,
  })
  const label = t('products.membership.freeHours')
  const pick = (next: string) => {
    setActivityId(next)
    if (next === NO_FREE_TIME) {
      setMinutes(null)
      pair.commit(null)
    } else if (minutes !== null) pair.commit({ activityId: next, minutes })
  }
  const options = [
    { value: NO_FREE_TIME, label: t('products.membership.noFreeHours') },
    ...activities
      .filter((activity) => activity.bookable || activity.id === product.freeTimeActivityId)
      .map((activity) => ({ value: activity.id, label: activity.name })),
  ]
  const select = (
    <AutosaveFrame
      label={label}
      status={pair.status}
      onAction={() => {
        runFieldSaveAction(pair.status, { retry: pair.retry, fix: () => undefined })
      }}
    >
      <AppSelect
        field
        onSurface
        label={label}
        sheetTitle={label}
        value={activityId}
        options={options}
        onChange={pick}
      />
    </AutosaveFrame>
  )
  if (activityId === NO_FREE_TIME) return <WholeRow>{select}</WholeRow>
  return (
    <>
      {select}
      <AutosaveField
        label={t('products.membership.perPeriod')}
        number={{ kind: 'decimal', unit: t('products.membership.hoursUnit') }}
        initial={minutes === null ? '' : hoursFieldText(minutes, i18n.language)}
        schema={freeHoursSchema}
        format={(value) => hoursFieldText(value, i18n.language)}
        save={(value) => {
          setMinutes(value)
          return writes.patch(product.id, { freeTimeActivityId: activityId, freeMinutesPerPeriod: value })
        }}
        describe={writes.describe}
      />
      <WholeRow>
        <Typography variant="caption">{t('products.membership.freeHoursHint')}</Typography>
      </WholeRow>
    </>
  )
}

// G-V1: a membership's period, group, price and VAT; with reservations, how far ahead it books and its free hours.
export const MembershipEditor = ({ product, onArchived }: { product: ProductDto; onArchived: () => void }) => {
  const { t } = useTranslation()
  const writes = useProductWrites()
  const groups = useMembershipGroups()
  const { reservations } = useCentreModules()
  return (
    <ProductEditorCard product={product} writes={writes} onArchived={onArchived}>
      <EditorGrid>
        <AutosaveField
          label={t('products.membership.period')}
          number={{ kind: 'whole', unit: t('products.membership.monthsUnit') }}
          initial={String(product.periodMonths)}
          schema={periodSchema}
          format={String}
          save={(periodMonths) => writes.patch(product.id, { periodMonths })}
          describe={writes.describe}
        />
        <AutosaveSelect
          label={t('products.membership.group')}
          initial={product.grantsGroupId}
          options={groups
            .filter((group) => group.archivedAt === null || group.id === product.grantsGroupId)
            .map((group) => ({ value: group.id, label: group.name }))}
          save={(grantsGroupId) => writes.patch(product.id, { grantsGroupId })}
          describe={writes.describe}
        />
        <PriceField product={product} writes={writes} label={t('products.price')} />
        <VatField product={product} writes={writes} />
        {reservations && (
          <>
            <WholeRow>
              <AutosaveField
                label={t('products.membership.horizon')}
                hint={t('products.membership.horizonHint')}
                number={{ kind: 'whole', unit: t('products.membership.daysUnit') }}
                initial={product.horizonDays === null ? '' : String(product.horizonDays)}
                schema={horizonSchema}
                format={(days) => (days === null ? '' : String(days))}
                save={(horizonDays) => writes.patch(product.id, { horizonDays })}
                describe={writes.describe}
              />
            </WholeRow>
            <FreeTimeFields product={product} writes={writes} />
          </>
        )}
      </EditorGrid>
    </ProductEditorCard>
  )
}
