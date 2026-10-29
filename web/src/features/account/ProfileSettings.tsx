import { useTranslation } from 'react-i18next'
import { Typography, useColorScheme } from '@mui/material'

import { useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { MoonIcon, SunIcon } from 'src/components/icons/icons'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { applyLanguage, currentLanguage } from 'src/i18n/language'

import { Group, SettingsCard } from './ProfileView.styles'
import { useMeRefresh } from './useMeRefresh'

import type { Language } from 'src/i18n/i18n'

type Appearance = 'system' | 'light' | 'dark'

// Jazyk applies at once and is stored in the profile; Vzhled is remembered on this device (design §8, Q7).
export const ProfileSettings = () => {
  const { t, i18n } = useTranslation()
  const { mode, setMode } = useColorScheme()
  const refresh = useMeRefresh()
  const updateProfile = useMeUpdateProfile()

  const changeLanguage = (language: Language) => {
    applyLanguage(i18n, language)
    updateProfile.mutate({ data: { language } }, refresh)
  }

  return (
    <SettingsCard>
      <Group>
        <Typography variant="subtitle1" component="h2">
          {t('account.profile.language')}
        </Typography>
        <SegmentedControl<Language>
          label={t('account.profile.language')}
          value={currentLanguage(i18n)}
          options={[
            { value: 'cs', label: t('languages.cs') },
            { value: 'en', label: t('languages.en') },
          ]}
          onChange={changeLanguage}
          disabled={updateProfile.isPending}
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
