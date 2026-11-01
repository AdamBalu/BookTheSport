import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router'
import { Typography } from '@mui/material'

import { ADMIN_BOOKING_RULES_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AutosaveCell } from 'src/components/form/AutosaveCell'
import { BenefitCardIcon } from 'src/components/icons/icons'
import { StackCard } from 'src/components/StackCard'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { apiErrorCode } from 'src/utils/apiError'

import { CellRow, ProviderAccept, ProviderHead, ProviderName, WideCell } from './BenefitCardsView.styles'
import { CoverageCell } from './CoverageCell'
import { providerMarkSchema, providerNameSchema } from './provider.schema'
import { useProviderWrites } from './useProviderWrites'

import type { BenefitActivityDto, BenefitProviderDto } from 'src/api/model'

type ProviderCardProps = {
  provider: BenefitProviderDto
  activities: readonly BenefitActivityDto[]
  checkInOff: boolean
}

const asIs = (text: string) => text

// A provider on screen-admin-benefit-cards (BEN-1, G-B1): the "Přijímáme" toggle, the name, the calendar mark and the
// minutes per card of each live sport, each saved by itself. Under check-in "Vypnuto" the toggle cannot be turned on.
export const ProviderCard = ({ provider, activities, checkInOff }: ProviderCardProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const toggleRef = useRef<HTMLInputElement>(null)
  const writes = useProviderWrites(provider.id)
  const [enabled, setEnabled] = useState(provider.enabled)
  const toggle = useFieldAutosave<boolean>({
    initial: provider.enabled,
    save: (next) =>
      writes.update({ enabled: next }).catch((error: unknown) => {
        if (apiErrorCode(error) === 'BENEFIT_NEEDS_CHECK_IN') setEnabled(false)
        throw error
      }),
    describe: writes.describe,
  })
  const minutesOf = (activityId: string) =>
    provider.coverage.find((row) => row.activityId === activityId)?.minutesPerCard ?? null

  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <ProviderHead off={checkInOff}>
        <BenefitCardIcon />
        <ProviderName id={titleId} variant="h2">
          {provider.name}
        </ProviderName>
        <ProviderAccept>
          <Typography variant="caption">{t('benefitCards.provider.accept')}</Typography>
          <ToggleSwitch
            edge="end"
            checked={enabled && !checkInOff}
            disabled={checkInOff}
            onChange={(_, checked) => {
              setEnabled(checked)
              toggle.commit(checked)
            }}
            slotProps={{
              input: { 'aria-label': t('benefitCards.provider.acceptLabel', { name: provider.name }), ref: toggleRef },
            }}
          />
          <FieldSaveStatus
            status={toggle.status}
            onAction={() => {
              runFieldSaveAction(toggle.status, { retry: toggle.retry, fix: () => toggleRef.current?.focus() })
            }}
          />
        </ProviderAccept>
      </ProviderHead>
      {checkInOff && (
        <div>
          <Typography variant="caption" component="p">
            {t('benefitCards.provider.needsCheckIn')}
          </Typography>
          <Button component={RouterLink} to={ADMIN_BOOKING_RULES_ROUTE} variant="text" size="small">
            {t('nav.bookingRules')}
          </Button>
        </div>
      )}
      <CellRow wide>
        <Typography variant="subtitle1">{t('benefitCards.provider.name')}</Typography>
        <AutosaveCell
          label={t('benefitCards.provider.name')}
          initial={provider.name}
          schema={providerNameSchema}
          format={asIs}
          save={(name) => writes.update({ name })}
          describe={writes.describe}
          cell={WideCell}
          place="beside"
        />
      </CellRow>
      <CellRow>
        <Typography variant="subtitle1">{t('benefitCards.provider.mark')}</Typography>
        <AutosaveCell
          label={t('benefitCards.provider.mark')}
          initial={provider.mark}
          schema={providerMarkSchema}
          format={asIs}
          save={(mark) => writes.update({ mark })}
          describe={writes.describe}
        />
      </CellRow>
      <Typography variant="caption" component="p">
        {t('benefitCards.coverage.title')}
      </Typography>
      {activities.map((activity) => (
        <CoverageCell key={activity.id} activity={activity} minutes={minutesOf(activity.id)} writes={writes} />
      ))}
    </StackCard>
  )
}
