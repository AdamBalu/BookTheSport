import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { RefusedValue } from 'src/components/fieldSave/refusedValue'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { Field, Label } from 'src/components/form/FormTextField.styles'
import { Grid2 } from 'src/components/Grid2'
import { SectionCard } from 'src/components/SectionCard'
import { AppSelect } from 'src/components/select/AppSelect'

import { addressFieldsOf } from './company.format'
import { addressLineSchema, dicSchema, icoSchema, legalNameSchema } from './company.schema'
import { CompanyField } from './CompanyField'
import { LabelLine } from './CompanyView.styles'

import type { CompanyWrites } from './useCompanyWrites'
import type { CompanyDto, Country } from 'src/api/model'

const COUNTRIES = ['CZ', 'SK'] as const satisfies readonly Country[]
const same = (text: string) => text

// "Firemní údaje" (G-P7): each field saves by itself. The api keeps the address as a list of filled lines, so the street
// comes first: without it the city would read back as the street.
export const CompanyDetailsCard = ({ company, writes }: { company: CompanyDto; writes: CompanyWrites }) => {
  const { t } = useTranslation()
  const address = useRef(addressFieldsOf(company))
  const [country, setCountry] = useState(company.country)
  const countrySave = useFieldAutosave<Country>({
    initial: company.country,
    save: (next) => writes.patchCompany({ country: next }),
    describe: writes.describe,
  })
  const saveAddress = (field: 'street' | 'city') => (value: string) => {
    address.current = { ...address.current, [field]: value }
    const { street, city } = address.current
    if (street === '') {
      return Promise.reject(
        new RefusedValue(field === 'street' ? 'company.details.streetRequired' : 'company.details.streetFirst'),
      )
    }
    return writes.patchCompany({ addressLines: city === '' ? [street] : [street, city] })
  }
  const countryLabel = t('company.details.country')

  return (
    <SectionCard title={t('company.details.title')}>
      <CompanyField
        label={t('company.details.legalName')}
        initial={company.legalName}
        schema={legalNameSchema}
        format={same}
        save={(legalName) => writes.patchCompany({ legalName })}
        describe={writes.describe}
      />
      <Grid2>
        <CompanyField
          label={t('company.details.ico')}
          inputMode="numeric"
          initial={company.ico ?? ''}
          schema={icoSchema}
          format={(ico) => ico ?? ''}
          save={(ico) => writes.patchCompany({ ico })}
          describe={writes.describe}
        />
        <CompanyField
          label={t('company.details.dic')}
          initial={company.dic ?? ''}
          schema={dicSchema}
          format={(dic) => dic ?? ''}
          save={(dic) => writes.patchCompany({ dic })}
          describe={writes.describe}
        />
      </Grid2>
      <CompanyField
        label={t('company.details.street')}
        initial={address.current.street}
        schema={addressLineSchema}
        format={same}
        save={saveAddress('street')}
        describe={writes.describe}
      />
      <CompanyField
        label={t('company.details.city')}
        initial={address.current.city}
        schema={addressLineSchema}
        format={same}
        save={saveAddress('city')}
        describe={writes.describe}
      />
      <Field>
        <LabelLine>
          <Label as="span">{countryLabel}</Label>
          <FieldSaveStatus
            place="title"
            status={countrySave.status}
            onAction={() => {
              runFieldSaveAction(countrySave.status, { retry: countrySave.retry, fix: () => undefined })
            }}
          />
        </LabelLine>
        <AppSelect<Country>
          field
          onSurface
          label={countryLabel}
          sheetTitle={countryLabel}
          value={country}
          onChange={(next) => {
            setCountry(next)
            countrySave.commit(next)
          }}
          options={COUNTRIES.map((value) => ({ value, label: t(`company.details.countries.${value}`) }))}
        />
      </Field>
    </SectionCard>
  )
}
