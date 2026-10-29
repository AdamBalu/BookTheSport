import { useTranslation } from 'react-i18next'

import { FormTextField } from 'src/components/form/FormTextField'
import { MailIcon, PhoneIcon } from 'src/components/icons/icons'

import { DetailsSection } from './DetailsSection'

import type { SiteDetailsValues } from './siteDetails.schema'
import type { Control } from 'react-hook-form'

// Mockup "Kontakty": the reception's phone and e-mail as guests see them on the public page.
export const ContactsCard = ({ control }: { control: Control<SiteDetailsValues> }) => {
  const { t } = useTranslation()
  return (
    <DetailsSection title={t('siteDetails.contacts.title')}>
      <FormTextField
        control={control}
        name="contactPhone"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        label={t('siteDetails.contacts.phone')}
        startIcon={<PhoneIcon />}
        onSurface
      />
      <FormTextField
        control={control}
        name="contactEmail"
        type="email"
        inputMode="email"
        autoComplete="off"
        label={t('siteDetails.contacts.email')}
        startIcon={<MailIcon />}
        onSurface
      />
    </DetailsSection>
  )
}
