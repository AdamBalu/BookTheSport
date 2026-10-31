import { useRef } from 'react'
import { Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { SectionCard } from 'src/components/SectionCard'

import type { RulesForm } from './useRulesForm'
import type { RefundTarget } from 'src/api/model'

const REFUND_TARGETS = ['credit', 'original_method'] as const

type RefundTargetCardProps = { form: RulesForm; refundTargets: readonly RefundTarget[] }

// "Kam vracet peníze po stornu" (G30, AS1): an option saves when it is chosen, its status at the end of the title row.
// "Původní platební metodou" waits for online payments.
export const RefundTargetCard = ({ form, refundTargets }: RefundTargetCardProps) => {
  const { t } = useTranslation()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const autosave = useFieldAutosave<RefundTarget>({
    initial: form.saver.saved().body.cancellation.refundTarget,
    save: (refundTarget) =>
      form.saver.apply((state) => ({
        ...state,
        body: { ...state.body, cancellation: { ...state.body.cancellation, refundTarget } },
      })),
    describe: form.saver.describe,
  })
  return (
    <SectionCard
      title={t('bookingRules.refund.title')}
      titleRef={titleRef}
      aside={
        <FieldSaveStatus
          place="title"
          status={autosave.status}
          onAction={() => {
            runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => titleRef.current?.focus() })
          }}
        />
      }
    >
      <Controller
        control={form.methods.control}
        name="refundTarget"
        render={({ field }) => (
          <ChoiceGroup
            name={field.name}
            label={t('bookingRules.refund.title')}
            srOnlyLabel
            stacked
            value={field.value}
            onChange={(value) => {
              const target = REFUND_TARGETS.find((option) => option === value)
              if (!target) return
              field.onChange(target)
              autosave.commit(target)
            }}
            onBlur={field.onBlur}
            options={REFUND_TARGETS.map((target) => {
              const available = refundTargets.includes(target)
              return {
                value: target,
                title: t(`bookingRules.refund.${target}.title`),
                caption: t(`bookingRules.refund.${target}.${available ? 'caption' : 'unavailable'}`),
                disabled: !available,
              }
            })}
          />
        )}
      />
    </SectionCard>
  )
}
