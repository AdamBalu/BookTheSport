import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveSwitchAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ReadRow } from 'src/components/ReadRow'
import { StackCard } from 'src/components/StackCard'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { formatVatRate, vatRatesOf } from 'src/utils/vatRates'

import { TitleSwitchRow } from './CompanyView.styles'

import type { CompanyWrites } from './useCompanyWrites'
import type { CompanyDto } from 'src/api/model'

// The rates the drawing names by what they apply to. A currency without this reading shows its curated rates in one row.
const NAMED_RATES: Partial<Record<string, readonly (readonly ['sport' | 'goods', number])[]>> = {
  CZK: [
    ['sport', 1200],
    ['goods', 2100],
  ],
}

// "Plátce DPH" (G-P7): the switch saves by itself and the rates are read-only; a list's own rate is picked in Ceníky. A
// non-payer has no rates to read.
export const VatCard = ({ company, writes }: { company: CompanyDto; writes: CompanyWrites }) => {
  const { t, i18n } = useTranslation()
  const { reservations } = useCentreModules()
  const toggle = useRef<HTMLInputElement>(null)
  const [vatPayer, setVatPayer] = useState(company.vatPayer)
  const save = useFieldAutosave<boolean>({
    initial: company.vatPayer,
    save: (next) => writes.patchCompany({ vatPayer: next }),
    describe: writes.describe,
  })
  const title = t('company.vat.title')
  const named = NAMED_RATES[company.currency]
  const rate = (rateBp: number) => formatVatRate(rateBp, i18n.language)

  return (
    <StackCard component="section" aria-label={title}>
      <TitleSwitchRow>
        <div>
          <Typography variant="h2">{title}</Typography>
          <Typography variant="caption" component="p">
            {t(vatPayer ? 'company.vat.captionPayer' : 'company.vat.captionNonPayer', { currency: company.currency })}
          </Typography>
        </div>
        <FieldSaveSwitchAnchor>
          <ToggleSwitch
            edge="end"
            checked={vatPayer}
            onChange={(_, checked) => {
              setVatPayer(checked)
              save.commit(checked)
            }}
            slotProps={{ input: { 'aria-label': title, ref: toggle } }}
          />
          <FieldSaveStatus
            status={save.status}
            onAction={() => {
              runFieldSaveAction(save.status, { retry: save.retry, fix: () => toggle.current?.focus() })
            }}
          />
        </FieldSaveSwitchAnchor>
      </TitleSwitchRow>
      {vatPayer && (
        <>
          <div>
            {named ? (
              named.map(([key, rateBp]) => (
                <ReadRow key={key}>
                  <Typography variant="subtitle1" component="span">
                    {t(`company.vat.${key}`)}
                  </Typography>
                  <span>{rate(rateBp)}</span>
                </ReadRow>
              ))
            ) : (
              <ReadRow>
                <Typography variant="subtitle1" component="span">
                  {t('company.vat.rates')}
                </Typography>
                <span>{vatRatesOf(company.currency).map(rate).join(', ')}</span>
              </ReadRow>
            )}
          </div>
          {reservations && (
            <Typography variant="caption" component="p">
              {t('company.vat.perList')}
            </Typography>
          )}
        </>
      )}
    </StackCard>
  )
}
