import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { CloseIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { AppMultiSelect } from 'src/components/select/AppMultiSelect'

import { GrowText, PayLaterRow } from './BookingRulesView.styles'

import type { AppSelectOption } from 'src/components/select/selectOption'

type PayLaterPickerDialogProps = {
  open: boolean
  kind: 'activities' | 'groups'
  options: readonly AppSelectOption[]
  chosen: readonly string[]
  onApply: (ids: string[]) => void
  onClose: () => void
}

// G27: who may pay at the desk, per sport or per group. The chosen items as removable rows above a multi-select
// dropdown of the live ones; "Použít" hands them to the form, only "Uložit změny" writes. Mounted per opening, so it
// starts from the form's choice.
export const PayLaterPickerDialog = ({ open, kind, options, chosen, onApply, onClose }: PayLaterPickerDialogProps) => {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string[]>(() =>
    options.map((option) => option.value).filter((id) => chosen.includes(id)),
  )
  const rows = options.filter((option) => draft.includes(option.value))
  const label = t(`bookingRules.payLater.${kind}.field`)
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t(`bookingRules.payLater.${kind}.dialog`)}
      width={mockupTokens.bookingRules.dialogWidth}
      onSubmit={(event) => {
        event.preventDefault()
        // React bubbles the dialog's submit through its portal into the rules form, which must not save.
        event.stopPropagation()
        onApply(draft)
      }}
      submitLabel={t('bookingRules.payLater.apply')}
      submitting={false}
    >
      <Typography variant="caption" component="p">
        {t(`bookingRules.payLater.${kind}.caption`)}
      </Typography>
      {rows.length > 0 && (
        <ListSurface>
          {rows.map((option) => (
            <PayLaterRow key={option.value}>
              {option.icon}
              <GrowText variant="subtitle1">{option.label}</GrowText>
              <IconButton
                aria-label={t('bookingRules.payLater.remove', { name: option.label })}
                onClick={() => {
                  setDraft(draft.filter((id) => id !== option.value))
                }}
              >
                <CloseIcon />
              </IconButton>
            </PayLaterRow>
          ))}
        </ListSurface>
      )}
      <FieldFrame label={label}>
        <AppMultiSelect
          field
          label={label}
          sheetTitle={label}
          values={draft}
          summary={(count) => t('bookingRules.payLater.chosen', { count })}
          onChange={(ids) => {
            setDraft(options.map((option) => option.value).filter((id) => ids.includes(id)))
          }}
          options={options}
        />
      </FieldFrame>
    </AppDialog>
  )
}
