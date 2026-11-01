import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AutosaveSwitchRow } from 'src/components/form/AutosaveSwitchRow'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'

import { Fields } from './CreditSettings.styles'
import { CustomRange } from './CustomRange'
import { PresetRows } from './PresetRows'
import { useCreditSettingsSave } from './useCreditSettingsSave'

import type { CreditSettingsDto } from 'src/api/model'

// "Dobití kreditu" (G-KC7): the amounts on offer and the customer's own amount. The caption follows what the api holds,
// never what is being typed, and so do the limits: switching a custom amount on with no range fills the currency's
// default on the api.
export const TopUpCard = ({ settings }: { settings: CreditSettingsDto }) => {
  const { t } = useTranslation()
  const { save, describe } = useCreditSettingsSave()
  const { customMinMinor: min, customMaxMinor: max } = settings
  const off = settings.presetsMinor.length === 0 && !settings.customAllowed
  return (
    <SectionCard title={t('creditSettings.topUp.title')}>
      <PresetRows presets={settings.presetsMinor} />
      <ListSurface>
        <AutosaveSwitchRow
          label={t('creditSettings.custom.label')}
          caption={t('creditSettings.custom.caption')}
          initial={settings.customAllowed}
          save={(customAllowed) => save({ customAllowed })}
          describe={describe}
        />
      </ListSurface>
      {settings.customAllowed && min !== null && max !== null && (
        <Fields>
          <CustomRange minMinor={min} maxMinor={max} />
        </Fields>
      )}
      <Typography variant="caption" component="p">
        {t(off ? 'creditSettings.topUp.off' : 'creditSettings.topUp.everywhere')}
      </Typography>
    </SectionCard>
  )
}
