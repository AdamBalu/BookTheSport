import { useTranslation } from 'react-i18next'
import { Typography, useColorScheme } from '@mui/material'

import { MoonIcon, SunIcon } from 'src/components/icons/icons'
import { SegmentedControl } from 'src/components/SegmentedControl'

import { Group, SettingsCard } from './ProfileView.styles'
import { useLanguageSetting } from './useLanguageSetting'

import type { Language } from 'src/i18n/i18n'

type Appearance = 'system' | 'light' | 'dark'

// Jazyk applies at once and is stored in the profile; Vzhled is remembered on this device (design §8, Q7).
export const ProfileSettings = () => {
  const { t } = useTranslation()
  const { mode, setMode } = useColorScheme()
  const language = useLanguageSetting()

  return (
    <SettingsCard>
      <Group>
        <Typography variant="subtitle1" component="h2">
          {t('account.profile.language')}
        </Typography>
        <SegmentedControl<Language>
          label={t('account.profile.language')}
          value={language.value}
          options={[
            { value: 'cs', label: t('languages.cs') },
            { value: 'en', label: t('languages.en') },
          ]}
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
          options={[
            { value: 'system', label: t('account.profile.appearanceSystem') },
            { value: 'light', label: t('account.profile.appearanceLight'), icon: <SunIcon /> },
            { value: 'dark', label: t('account.profile.appearanceDark'), icon: <MoonIcon /> },
          ]}
          onChange={setMode}
        />
      </Group>
    </SettingsCard>
  )
}
