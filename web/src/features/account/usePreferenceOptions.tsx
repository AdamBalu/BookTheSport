import { useTranslation } from 'react-i18next'

import { MoonIcon, SunIcon } from 'src/components/icons/icons'

import type { ReactNode } from 'react'
import type { Language } from 'src/i18n/i18n'

export type Appearance = 'system' | 'light' | 'dark'

type PreferenceOption<T> = { value: T; label: string; icon?: ReactNode }

// The choices Profil and the account menu both offer.
export const usePreferenceOptions = () => {
  const { t } = useTranslation()
  const languageOptions: PreferenceOption<Language>[] = [
    { value: 'cs', label: t('languages.cs') },
    { value: 'en', label: t('languages.en') },
  ]
  const appearanceOptions: PreferenceOption<Appearance>[] = [
    { value: 'system', label: t('account.profile.appearanceSystem') },
    { value: 'light', label: t('account.profile.appearanceLight'), icon: <SunIcon /> },
    { value: 'dark', label: t('account.profile.appearanceDark'), icon: <MoonIcon /> },
  ]
  return { languageOptions, appearanceOptions }
}
