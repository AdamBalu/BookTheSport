import { useTranslation } from 'react-i18next'
import { Typography, useColorScheme } from '@mui/material'

import { SegmentedControl } from 'src/components/SegmentedControl'

import { Group, SettingsCard } from './ProfileView.styles'
import { useLanguageSetting } from './useLanguageSetting'
import { type Appearance, usePreferenceOptions } from './usePreferenceOptions'

import type { Language } from 'src/i18n/i18n'

// Jazyk applies at once and is stored in the profile; Vzhled is remembered on this device (design §8, Q7).
export const ProfileSettings = () => {
  const { t } = useTranslation()
  const { mode, setMode } = useColorScheme()
  const language = useLanguageSetting()
  const { languageOptions, appearanceOptions } = usePreferenceOptions()

  return (
    <SettingsCard>
      <Group>
        <Typography variant="subtitle1" component="h2">
          {t('account.profile.language')}
        </Typography>
        <SegmentedControl<Language>
          label={t('account.profile.language')}
          value={language.value}
          options={languageOptions}
          onChange={language.change}
        />
      </Group>
      <Group>
        <Typography variant="subtitle1" component="h2">
          {t('account.profile.appearance')}
        </Typography>
        <SegmentedControl<Appearance>
          label={t('account.profile.appearance')}
          value={mode ?? 'system'}
          options={appearanceOptions}
          onChange={setMode}
        />
      </Group>
    </SettingsCard>
  )
}
