import { useTranslation } from 'react-i18next'

import { siteDetailsUpdateBodyDescriptionMax } from 'src/api/zod/site/site.zod'
import { FormTextField } from 'src/components/form/FormTextField'

import { DetailsSection } from './DetailsSection'

import type { SiteDetailsValues } from './siteDetails.schema'
import type { Control } from 'react-hook-form'

// Mockup "O centru": the tagline under the centre's name and the short text about it.
export const AboutCard = ({ control }: { control: Control<SiteDetailsValues> }) => {
  const { t } = useTranslation()
  return (
    <DetailsSection title={t('siteDetails.about.title')}>
      <FormTextField control={control} name="tagline" label={t('siteDetails.about.tagline')} onSurface />
      <FormTextField
        control={control}
        name="description"
        label={t('siteDetails.about.description')}
        multiline="short"
        maxLength={siteDetailsUpdateBodyDescriptionMax}
        onSurface
      />
    </DetailsSection>
  )
}
