import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useAutosaveText } from 'src/components/fieldSave/useAutosaveText'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AutosaveInput } from 'src/components/form/AutosaveInput'
import { AutosaveSwitchRow } from 'src/components/form/AutosaveSwitchRow'
import { StatusSwitchRow } from 'src/components/form/StatusSwitchRow'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { RowText } from 'src/components/SplitList.styles'

import { monthsSchema } from './creditSettings.schema'
import { LabelledRow, SaveSlot } from './CreditSettings.styles'
import { useCreditSettingsSave } from './useCreditSettingsSave'

import type { CreditSettingsDto } from 'src/api/model'

const MonthsField = ({ months }: { months: number | null }) => {
  const { t } = useTranslation()
  const { save, describe } = useCreditSettingsSave()
  const field = useAutosaveText<number>({
    initial: months === null ? '' : String(months),
    schema: monthsSchema,
    format: String,
    save: (expiryMonths) => save({ expiryMonths }),
    describe,
  })
  return (
    <LabelledRow>
      <RowText>
        <Typography variant="subtitle1" component="p">
          {t('creditSettings.expiry.label')}
        </Typography>
        <Typography variant="caption" component="p">
          {t('creditSettings.expiry.caption')}
        </Typography>
      </RowText>
      <AutosaveInput
        className="tnum"
        label={t('creditSettings.expiry.title')}
        number={{ kind: 'whole', unit: t('creditSettings.expiry.unit') }}
        field={field}
      />
      <SaveSlot>
        <FieldSaveStatus place="cell" status={field.status} onAction={field.onAction} />
      </SaveSlot>
    </LabelledRow>
  )
}

// "Platnost kreditu" (G-KC7). Turning "Nepropadá" off saves nothing by itself: the rule starts once the field holds its
// months, because money must not start to lapse on a number nobody chose. Until then credit still never lapses.
export const ExpiryCard = ({ settings }: { settings: CreditSettingsDto }) => {
  const { t } = useTranslation()
  const { save, describe } = useCreditSettingsSave()
  const [never, setNever] = useState(settings.expiryMonths === null)
  const neverSave = useFieldAutosave<boolean>({
    initial: never,
    save: () => save({ expiryMonths: null }),
    describe,
    same: () => false,
  })
  return (
    <SectionCard title={t('creditSettings.expiry.title')}>
      {!never && <MonthsField months={settings.expiryMonths} />}
      <ListSurface>
        <StatusSwitchRow
          label={t('creditSettings.expiry.never')}
          checked={never}
          status={neverSave.status}
          retry={neverSave.retry}
          onChange={(next) => {
            setNever(next)
            if (next && settings.expiryMonths !== null) neverSave.commit(next)
          }}
        />
        <AutosaveSwitchRow
          label={t('creditSettings.payout.label')}
          caption={t('creditSettings.payout.caption')}
          initial={settings.payoutAllowed}
          save={(payoutAllowed) => save({ payoutAllowed })}
          describe={describe}
        />
      </ListSurface>
    </SectionCard>
  )
}
