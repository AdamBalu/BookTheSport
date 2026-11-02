import { useRef, useState } from 'react'
import { Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { UsersIcon } from 'src/components/icons/icons'
import { SportIcon } from 'src/components/icons/SportIcon'
import { StatusBadge } from 'src/components/StatusBadge'

import { ChosenBadges, GrowText, PayLaterRow } from './BookingRulesView.styles'
import { PayLaterPickerDialog } from './PayLaterPickerDialog'

import type { RulesForm } from './useRulesForm'
import type { AppSelectOption } from 'src/components/select/selectOption'

type PayLaterKind = 'activities' | 'groups'

const FIELD = { activities: 'activityIds', groups: 'groupIds' } as const
const ICON = { activities: <SportIcon preset={null} />, groups: <UsersIcon /> }

type PayLaterListRowProps = { form: RulesForm; kind: PayLaterKind; options: readonly AppSelectOption[] }

// One pay-later list (G27, AS3): the chosen items as badges and "Upravit"; the dialog's "Použít" saves the list, with
// the status beside "Upravit". The X of a refused list returns to "Upravit".
export const PayLaterListRow = ({ form, kind, options }: PayLaterListRowProps) => {
  const { t } = useTranslation()
  const editRef = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  // Each opening mounts a fresh dialog (its draft starts from the form); it stays mounted while it closes.
  const [openings, setOpenings] = useState(0)
  const autosave = useFieldAutosave<string[]>({
    initial: form.saver.saved().body.payLater[FIELD[kind]],
    save: (ids) =>
      form.saver.apply((state) => ({
        ...state,
        body: { ...state.body, payLater: { ...state.body.payLater, [FIELD[kind]]: ids } },
      })),
    describe: form.saver.describe,
  })

  return (
    <Controller
      control={form.methods.control}
      name={FIELD[kind]}
      render={({ field }) => {
        const chosen = options.filter((option) => field.value.includes(option.value))
        return (
          <PayLaterRow>
            {ICON[kind]}
            <GrowText component="div">
              <Typography variant="subtitle1">{t(`bookingRules.payLater.${kind}.title`)}</Typography>
              {chosen.length > 0 ? (
                <ChosenBadges>
                  {chosen.map((option) => (
                    <StatusBadge key={option.value} tone="accent">
                      {option.label}
                    </StatusBadge>
                  ))}
                </ChosenBadges>
              ) : (
                <Typography variant="caption" component="p">
                  {t('bookingRules.payLater.none')}
                </Typography>
              )}
            </GrowText>
            <FieldSaveAnchor>
              <Button
                ref={editRef}
                variant="text"
                size="small"
                aria-label={t(`bookingRules.payLater.${kind}.edit`)}
                onClick={() => {
                  setOpenings(openings + 1)
                  setEditing(true)
                }}
              >
                {t('bookingRules.payLater.editLabel')}
              </Button>
              <FieldSaveStatus
                place="label"
                status={autosave.status}
                onAction={() => {
                  runFieldSaveAction(autosave.status, {
                    retry: autosave.retry,
                    fix: () => editRef.current?.focus(),
                  })
                }}
              />
            </FieldSaveAnchor>
            {openings > 0 && (
              <PayLaterPickerDialog
                key={openings}
                open={editing}
                kind={kind}
                options={options}
                chosen={field.value}
                onApply={(ids) => {
                  field.onChange(ids)
                  setEditing(false)
                  autosave.commit(ids)
                }}
                onClose={() => {
                  setEditing(false)
                }}
              />
            )}
          </PayLaterRow>
        )
      }}
    />
  )
}
