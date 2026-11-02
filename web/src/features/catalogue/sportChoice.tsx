import { getI18n } from 'react-i18next'

import { SportPreset } from 'src/api/model'
import { SportIcon } from 'src/components/icons/SportIcon'

import type { TFunction } from 'i18next'
import type { CentreContextDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

// "Jiný sport" in the Sport dropdown: the api's null preset.
export const CUSTOM_SPORT = 'custom'
export const SPORT_CHOICES = [...Object.values(SportPreset), CUSTOM_SPORT] as const
export type SportChoice = (typeof SPORT_CHOICES)[number]

export const presetOf = (choice: SportChoice | null) => (choice === null || choice === CUSTOM_SPORT ? null : choice)

export const sportOptions = (t: TFunction, locale: string): AppSelectOption<SportChoice>[] => [
  ...Object.values(SportPreset)
    .map((preset) => ({
      value: preset,
      label: t(`catalogue.sportPreset.${preset}`),
      icon: <SportIcon preset={preset} />,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, locale)),
  { value: CUSTOM_SPORT, label: t('catalogue.activity.customSport'), icon: <SportIcon preset={null} /> },
]

// A name is stored once, in the centre's language, whichever language the admin reads the list in.
export const presetDefaultName = (preset: SportPreset, centreLanguage: CentreContextDto['defaultLanguage']) =>
  getI18n().getFixedT(centreLanguage)(`catalogue.sportPreset.${preset}`)

// A later pick replaces only an empty name or the previous pick's default; anything typed is the admin's.
export const nextName = ({
  current,
  previousDefault,
  nextDefault,
}: {
  current: string
  previousDefault: string
  nextDefault: string
}) => (current.trim() === '' || current === previousDefault ? nextDefault : current)
