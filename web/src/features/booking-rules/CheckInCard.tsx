import { useRef } from 'react'
import { Controller, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getBookingRulesGetQueryKey } from 'src/api/endpoints/booking-rules/booking-rules'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { SectionCard } from 'src/components/SectionCard'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { apiErrorCode } from 'src/utils/apiError'

import { RecommendedBadge, RuleRow } from './BookingRulesView.styles'
import { KioskList } from './KioskList'

import type { RulesForm } from './useRulesForm'
import type { CheckInMode, KioskDto } from 'src/api/model'

const MODES = ['when_needed', 'off', 'everyone'] as const satisfies readonly CheckInMode[]

// "Vypnuto" takes the toggle's value with it, so the toggle's last commit may no longer be what is saved.
const neverSame = () => false

const applyCheckIn = (form: RulesForm, change: (mode: CheckInMode, selfCheckIn: boolean) => [CheckInMode, boolean]) =>
  form.saver.apply((state) => {
    const [mode, selfCheckIn] = change(state.body.checkIn.mode, state.body.checkIn.selfCheckIn)
    return { ...state, body: { ...state.body, checkIn: { mode, selfCheckIn } } }
  })

type CheckInCardProps = { form: RulesForm; kiosks: readonly KioskDto[]; offBlocked: boolean }

// "Check-in" (CHK-0, G-K20, AS1): the mode and the toggle each save when they change, their statuses in the title and beside
// the toggle. The api refuses self check-in under "Vypnuto", so that mode turns it off; the tablets stay paired either way.
// Benefit cards need check-in (G-B13): "Vypnuto" is disabled, and when another session got there first the save is
// refused, the toast says why and the card returns to what is saved.
export const CheckInCard = ({ form, kiosks, offBlocked }: CheckInCardProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { control, setValue } = form.methods
  const titleRef = useRef<HTMLHeadingElement>(null)
  const toggleRef = useRef<HTMLInputElement>(null)
  const saved = form.saver.saved().body.checkIn
  const modeSave = useFieldAutosave<CheckInMode>({
    initial: saved.mode,
    save: (mode) =>
      applyCheckIn(form, (_, selfCheckIn) => [mode, mode !== 'off' && selfCheckIn]).catch((error: unknown) => {
        if (apiErrorCode(error) === 'BENEFIT_NEEDS_CHECK_IN') {
          const current = form.saver.saved().body.checkIn
          setValue('checkInMode', current.mode)
          setValue('selfCheckIn', current.selfCheckIn)
          enqueueSnackbar(t('errors.BENEFIT_NEEDS_CHECK_IN'), { variant: 'error' })
          void queryClient.invalidateQueries({ queryKey: getBookingRulesGetQueryKey() })
        }
        throw error
      }),
    describe: form.saver.describe,
  })
  const toggleSave = useFieldAutosave<boolean>({
    initial: saved.selfCheckIn,
    same: neverSame,
    save: (selfCheckIn) => applyCheckIn(form, (mode) => [mode, selfCheckIn]),
    describe: form.saver.describe,
  })
  const off = useWatch({ control, name: 'checkInMode' }) === 'off'
  const selfCheckIn = useWatch({ control, name: 'selfCheckIn' })
  const label = t('bookingRules.checkIn.self.title')

  return (
    <SectionCard
      title={t('bookingRules.checkIn.title')}
      titleRef={titleRef}
      aside={
        <FieldSaveStatus
          place="title"
          status={modeSave.status}
          onAction={() => {
            runFieldSaveAction(modeSave.status, { retry: modeSave.retry, fix: () => titleRef.current?.focus() })
          }}
        />
      }
    >
      <Typography variant="caption">{t('bookingRules.checkIn.caption')}</Typography>
      <Controller
        control={control}
        name="checkInMode"
        render={({ field }) => (
          <ChoiceGroup
            name={field.name}
            label={t('bookingRules.checkIn.title')}
            srOnlyLabel
            stacked
            value={field.value}
            onChange={(value) => {
              const mode = MODES.find((option) => option === value)
              if (!mode) return
              field.onChange(mode)
              if (mode === 'off') setValue('selfCheckIn', false)
              modeSave.commit(mode)
            }}
            onBlur={field.onBlur}
            options={MODES.map((mode) => ({
              value: mode,
              title: (
                <>
                  {t(`bookingRules.checkIn.mode.${mode}.title`)}
                  {mode === 'when_needed' && (
                    <RecommendedBadge tone="neutral">{t('bookingRules.checkIn.recommended')}</RecommendedBadge>
                  )}
                </>
              ),
              caption: t(`bookingRules.checkIn.mode.${mode}.caption`),
              disabled: mode === 'off' && offBlocked,
              note: mode === 'off' && offBlocked && (
                <Typography variant="caption" component="p">
                  {t('bookingRules.checkIn.offBlocked')}
                </Typography>
              ),
            }))}
          />
        )}
      />
      <RuleRow columns="stepper" off={off} aria-disabled={off}>
        <div>
          <Typography variant="subtitle1">{label}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.checkIn.self.caption')}
          </Typography>
        </div>
        <FieldSaveAnchor>
          <Controller
            control={control}
            name="selfCheckIn"
            render={({ field }) => (
              <ToggleSwitch
                edge="end"
                checked={field.value}
                disabled={off}
                onChange={(_, checked) => {
                  field.onChange(checked)
                  toggleSave.commit(checked)
                }}
                slotProps={{ input: { 'aria-label': label, ref: toggleRef } }}
              />
            )}
          />
          <FieldSaveStatus
            place="label"
            status={toggleSave.status}
            onAction={() => {
              runFieldSaveAction(toggleSave.status, { retry: toggleSave.retry, fix: () => toggleRef.current?.focus() })
            }}
          />
        </FieldSaveAnchor>
      </RuleRow>
      {off && (
        <Typography variant="caption" component="p">
          {t('bookingRules.checkIn.self.needsMode')}
        </Typography>
      )}
      {(selfCheckIn || kiosks.length > 0) && <KioskList kiosks={kiosks} />}
    </SectionCard>
  )
}
