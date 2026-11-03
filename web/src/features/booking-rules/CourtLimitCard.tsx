import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { bookingRulesSaveBodyCourtLimitCentreMax } from 'src/api/zod/booking-rules/booking-rules.zod'
import { Button } from 'src/components/Button'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { GroupIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { Stepper } from 'src/components/Stepper'

import { ChosenBadges, GrowText, PayLaterRow, RuleRow, StepValue } from './BookingRulesView.styles'
import { CourtLimitDialog } from './CourtLimitDialog'

import type { RulesForm } from './useRulesForm'
import type { SaveCourtLimitDto, SaveCourtLimitGroupDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

const CENTRE_MIN = 1

const withCourtLimit = (form: RulesForm, change: Partial<SaveCourtLimitDto>) =>
  form.saver.apply((state) => ({
    ...state,
    body: { ...state.body, courtLimit: { ...state.body.courtLimit, ...change } },
  }))

type CourtLimitCardProps = { form: RulesForm; groupOptions: readonly AppSelectOption[] }

// "Více kurtů najednou" (§18, G44, G45): how many courts a customer may hold at once. The centre's default saves on
// each stepper press; the groups that may hold more save when their dialog applies. Counts come from the saved rules.
export const CourtLimitCard = ({ form, groupOptions }: CourtLimitCardProps) => {
  const { t } = useTranslation()
  const saved = form.saver.saved().body.courtLimit
  const [centre, setCentre] = useState(saved.centre)
  const [groups, setGroups] = useState<SaveCourtLimitGroupDto[]>(saved.groups)
  const [editing, setEditing] = useState(false)
  const [openings, setOpenings] = useState(0)
  const stepperRef = useRef<HTMLDivElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)
  const centreSave = useFieldAutosave<number>({
    initial: saved.centre,
    save: (value) => withCourtLimit(form, { centre: value }),
    describe: form.saver.describe,
  })
  const groupsSave = useFieldAutosave<SaveCourtLimitGroupDto[]>({
    initial: saved.groups,
    save: (value) => withCourtLimit(form, { groups: value }),
    describe: form.saver.describe,
  })
  const label = t('bookingRules.courtLimit.label')
  const named = groups.flatMap((row) => {
    const name = groupOptions.find((option) => option.value === row.groupId)?.label
    return name === undefined ? [] : [{ ...row, name }]
  })

  return (
    <SectionCard title={t('bookingRules.courtLimit.title')}>
      <RuleRow columns="stepper">
        <div>
          <Typography variant="subtitle1">{label}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.courtLimit.caption')}
          </Typography>
        </div>
        <FieldSaveAnchor ref={stepperRef}>
          <Stepper
            value={centre}
            min={CENTRE_MIN}
            max={bookingRulesSaveBodyCourtLimitCentreMax}
            onChange={(value) => {
              setCentre(value)
              centreSave.commit(value)
            }}
            label={label}
            fewerLabel={t('bookingRules.courtLimit.fewer', { name: label })}
            moreLabel={t('bookingRules.courtLimit.more', { name: label })}
          >
            <StepValue aria-live="polite">{centre}</StepValue>
          </Stepper>
          <FieldSaveStatus
            place="label"
            status={centreSave.status}
            onAction={() => {
              runFieldSaveAction(centreSave.status, {
                retry: centreSave.retry,
                fix: () => stepperRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(),
              })
            }}
          />
        </FieldSaveAnchor>
      </RuleRow>
      <ListSurface>
        <PayLaterRow>
          <GroupIcon />
          <GrowText component="div">
            <Typography variant="subtitle1">{t('bookingRules.courtLimit.groups')}</Typography>
            {named.length > 0 ? (
              <ChosenBadges>
                {named.map((row) => (
                  <StatusBadge key={row.groupId} tone="accent">
                    {t('bookingRules.courtLimit.badge', { name: row.name, count: row.limit })}
                  </StatusBadge>
                ))}
              </ChosenBadges>
            ) : (
              <Typography variant="caption" component="p">
                {t('bookingRules.courtLimit.noGroup')}
              </Typography>
            )}
          </GrowText>
          <FieldSaveAnchor>
            <Button
              ref={editRef}
              variant="text"
              size="small"
              aria-label={t('bookingRules.courtLimit.edit')}
              onClick={() => {
                setOpenings(openings + 1)
                setEditing(true)
              }}
            >
              {t('bookingRules.payLater.editLabel')}
            </Button>
            <FieldSaveStatus
              place="label"
              status={groupsSave.status}
              onAction={() => {
                runFieldSaveAction(groupsSave.status, { retry: groupsSave.retry, fix: () => editRef.current?.focus() })
              }}
            />
          </FieldSaveAnchor>
          {openings > 0 && (
            <CourtLimitDialog
              key={openings}
              open={editing}
              centre={centre}
              groups={groups}
              options={groupOptions}
              onApply={(next) => {
                setGroups(next)
                setEditing(false)
                groupsSave.commit(next)
              }}
              onClose={() => {
                setEditing(false)
              }}
            />
          )}
        </PayLaterRow>
      </ListSurface>
    </SectionCard>
  )
}
