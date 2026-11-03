import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { bookingRulesSaveBodyCourtLimitGroupsItemLimitMax } from 'src/api/zod/booking-rules/booking-rules.zod'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { AlertIcon, CloseIcon, GroupIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { AppSelect } from 'src/components/select/AppSelect'
import { Stepper } from 'src/components/Stepper'

import { GrowText, RowError, StepValue, WrapRow } from './BookingRulesView.styles'

import type { SaveCourtLimitGroupDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

const LIMIT_MIN = 1

type CourtLimitDialogProps = {
  open: boolean
  centre: number
  groups: readonly SaveCourtLimitGroupDto[]
  options: readonly AppSelectOption[]
  onApply: (groups: SaveCourtLimitGroupDto[]) => void
  onClose: () => void
}

// G45 "Více kurtů podle skupiny": the groups with their own count as rows of a stepper and a remove, and "Přidat
// skupinu" (a dropdown of the live groups without the default one). A count not above the centre's default rings its
// row with one line and holds "Použít". Mounted per opening, so it starts from the saved list.
export const CourtLimitDialog = ({ open, centre, groups, options, onApply, onClose }: CourtLimitDialogProps) => {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<SaveCourtLimitGroupDto[]>(() => [...groups])
  const nameOf = (groupId: string) => options.find((option) => option.value === groupId)?.label ?? ''
  const tooLow = (limit: number) => limit <= centre
  const addable = options.filter((option) => !draft.some((row) => row.groupId === option.value))
  const update = (groupId: string, limit: number) => {
    setDraft(draft.map((row) => (row.groupId === groupId ? { groupId, limit } : row)))
  }
  const add = t('bookingRules.courtLimit.dialog.add')

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('bookingRules.courtLimit.dialog.title')}
      width={mockupTokens.bookingRules.courtDialogWidth}
      onSubmit={(event) => {
        event.preventDefault()
        // React bubbles the dialog's submit through its portal; nothing above it may handle it.
        event.stopPropagation()
        onApply(draft)
      }}
      submitLabel={t('bookingRules.payLater.apply')}
      submitting={false}
      submitDisabled={draft.some((row) => tooLow(row.limit))}
    >
      <Typography variant="caption" component="p">
        {t('bookingRules.courtLimit.dialog.intro', { count: centre })}
      </Typography>
      {draft.length > 0 && (
        <ListSurface>
          {draft.map((row) => {
            const name = nameOf(row.groupId)
            return (
              <WrapRow key={row.groupId}>
                <GroupIcon />
                <GrowText variant="subtitle1">{name}</GrowText>
                <Stepper
                  value={row.limit}
                  min={LIMIT_MIN}
                  max={bookingRulesSaveBodyCourtLimitGroupsItemLimitMax}
                  onChange={(limit) => {
                    update(row.groupId, limit)
                  }}
                  label={name}
                  fewerLabel={t('bookingRules.courtLimit.fewer', { name })}
                  moreLabel={t('bookingRules.courtLimit.more', { name })}
                >
                  <StepValue>{row.limit}</StepValue>
                </Stepper>
                <IconButton
                  aria-label={t('bookingRules.payLater.remove', { name })}
                  onClick={() => {
                    setDraft(draft.filter((other) => other.groupId !== row.groupId))
                  }}
                >
                  <CloseIcon />
                </IconButton>
                {tooLow(row.limit) && (
                  <RowError role="alert">
                    <AlertIcon />
                    {t('bookingRules.courtLimit.dialog.tooLow', { count: centre })}
                  </RowError>
                )}
              </WrapRow>
            )
          })}
        </ListSurface>
      )}
      {addable.length > 0 && (
        <FieldFrame label={add}>
          <AppSelect
            field
            label={add}
            sheetTitle={add}
            placeholder={t('bookingRules.courtLimit.dialog.placeholder')}
            value={null}
            options={addable}
            onChange={(groupId) => {
              const limit = Math.min(centre + 1, bookingRulesSaveBodyCourtLimitGroupsItemLimitMax)
              setDraft([...draft, { groupId, limit }])
            }}
          />
        </FieldFrame>
      )}
    </AppDialog>
  )
}
