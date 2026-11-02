import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import {
  useCustomerGroupsArchive,
  useCustomerGroupsCreate,
  useCustomerGroupsUpdate,
} from 'src/api/endpoints/customer-groups/customer-groups'
import { mockupTokens } from 'src/app/tokens'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { ChoiceCards } from 'src/components/form/ChoiceCards'
import { FormTextField } from 'src/components/form/FormTextField'
import { ReadRow } from 'src/components/ReadRow'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { centreToday } from 'src/utils/localTime'

import { sameValidity } from './customerGroups.format'
import {
  createGroupBody,
  draftValidity,
  groupSchema,
  type GroupValues,
  toGroupValues,
  updateGroupBody,
} from './group.schema'
import { FieldStack } from './GroupDialog.styles'
import { ImpactCard } from './ImpactCard'
import { useGroupImpact } from './useGroupImpact'
import { useGroupsRefresh } from './useGroupsRefresh'
import { ValidityFields } from './ValidityFields'

import type { CreatableGroupJoinRule, CustomerGroupDto, GroupValidityKind } from 'src/api/model'

type GroupDialogProps = { open: boolean; group: CustomerGroupDto | null; onClose: () => void }

const JOIN_RULES = ['manual', 'desk_verified', 'membership'] as const satisfies CreatableGroupJoinRule[]

// Where an invalid rule belongs on the form: the kind's own input, or the kind itself.
const VALIDITY_FIELD: Record<GroupValidityKind, 'untilDate' | 'untilMmdd' | 'months' | 'kind'> = {
  permanent: 'kind',
  until_date: 'untilDate',
  yearly: 'untilMmdd',
  months: 'months',
  document: 'kind',
}

// screen-admin-customer-groups, the group dialog: create (G9: the join rule as two cards, fixed afterwards) or edit
// (the name and the validity rule; a changed rule in use asks whether it is recomputed for today's members, XC-26).
export const GroupDialog = ({ open, group, onClose }: GroupDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { timezone } = useCentre()
  const { reservations, passes } = useCentreModules()
  const today = centreToday(timezone)
  const refresh = useGroupsRefresh()
  const create = useCustomerGroupsCreate()
  const update = useCustomerGroupsUpdate()
  const archive = useCustomerGroupsArchive()
  const { control, handleSubmit, reset, setError, setValue, getValues } = useForm<GroupValues>({
    resolver: zodResolver(groupSchema),
    values: toGroupValues(group, today),
  })
  const [joinRule, kind, untilDate, untilMmdd, months] = useWatch({
    control,
    name: ['joinRule', 'kind', 'untilDate', 'untilMmdd', 'months'],
  })
  const draft = draftValidity({ kind, untilDate, untilMmdd, months })
  const changed = group !== null && draft !== null && !sameValidity(draft, group.validity)
  const asksImpact = open && changed && group.memberCount > 0
  const impact = useGroupImpact(group?.id ?? '', asksImpact ? draft : null)
  const busy = create.isPending || update.isPending || archive.isPending

  const close = () => {
    reset()
    onClose()
  }
  const feedback = (key: string) => ({
    onSuccess: (saved: CustomerGroupDto) => {
      enqueueSnackbar(t(key, { name: saved.name }), { variant: 'success' })
      close()
    },
    onError: (error: unknown) => {
      const code = apiErrorCode(error)
      if (code === 'GROUP_NAME_TAKEN') setError('name', { message: 'errors.GROUP_NAME_TAKEN' })
      if (code === 'INVALID_GROUP_VALIDITY') {
        setError(VALIDITY_FIELD[getValues('kind')], { message: 'errors.INVALID_GROUP_VALIDITY' })
      }
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
    onSettled: () => {
      refresh(group?.id)
    },
  })
  const onSubmit = handleSubmit((values) => {
    if (!group) {
      create.mutate({ data: createGroupBody(values) }, feedback('customerGroups.created'))
      return
    }
    const data = updateGroupBody(values, group, impact.status === 'ready')
    if (Object.keys(data).length === 0) close()
    else update.mutate({ groupId: group.id, data }, feedback('customerGroups.saved'))
  })
  // The join rule decides whether a document's expiry can be the rule; a manual group falls back to "Trvale", and the
  // api takes a membership group only with that rule: the membership sets the dates (G-V12).
  const changeJoinRule = (next: string) => {
    if (next === 'membership' || (next === 'manual' && getValues('kind') === 'document')) setValue('kind', 'permanent')
  }
  // A recompute was chosen for the rule then on screen; a changed rule starts again from new members only (XC-26).
  const changeRule = () => {
    setValue('scope', 'new')
  }

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={
        group ? t('customerGroups.dialog.editTitle', { name: group.name }) : t('customerGroups.dialog.createTitle')
      }
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(group ? 'customerGroups.dialog.save' : 'customerGroups.dialog.create')}
      submitting={create.isPending || update.isPending}
      submitDisabled={archive.isPending}
      closeDisabled={busy}
      width={mockupTokens.customerGroups.dialogWidth}
      extraAction={
        group && (
          <DangerTextButton
            variant="text"
            size="small"
            loading={archive.isPending}
            disabled={busy}
            onClick={() => {
              archive.mutate({ groupId: group.id }, feedback('customerGroups.archived'))
            }}
          >
            {t('customerGroups.dialog.archive')}
          </DangerTextButton>
        )
      }
    >
      <FormTextField
        control={control}
        name="name"
        label={t('customerGroups.dialog.name')}
        autoComplete="off"
        onSurface
      />
      {!group && (
        <FieldStack>
          <ChoiceCards
            control={control}
            name="joinRule"
            label={t('customerGroups.dialog.joinRule')}
            raised
            threeInRow
            onChange={changeJoinRule}
            options={JOIN_RULES.filter((value) => value !== 'membership' || passes).map((value) => ({
              value,
              title: t(`customerGroups.joinRule.${value}`),
              caption: t(`customerGroups.joinOptionCaption.${value}`),
            }))}
          />
          <Typography variant="caption" component="p">
            {t('customerGroups.dialog.joinRuleFixed')}
          </Typography>
        </FieldStack>
      )}
      {group?.joinRule === 'membership' ? (
        <div>
          <ReadRow>
            <Typography variant="body2" color="textSecondary" component="span">
              {t('customerGroups.dialog.joinRule')}
            </Typography>
            <span>{t('customerGroups.joinRule.membership')}</span>
          </ReadRow>
          <ReadRow>
            <Typography variant="body2" color="textSecondary" component="span">
              {t('customerGroups.column.validity')}
            </Typography>
            <span>{t('customerGroups.validity.membership')}</span>
          </ReadRow>
        </div>
      ) : (
        joinRule !== 'membership' && (
          <ValidityFields
            control={control}
            joinRule={joinRule}
            kind={kind}
            draft={draft}
            saved={group?.validity ?? null}
            today={today}
            timezone={timezone}
            onRuleChange={changeRule}
          />
        )
      )}
      {group && asksImpact && (
        <ImpactCard control={control} memberCount={group.memberCount} rule={draft} impact={impact} />
      )}
      {group?.joinRule !== 'membership' && (
        <Typography variant="caption" component="p">
          {t(
            `${
              group
                ? 'customerGroups.dialog.editNote'
                : joinRule === 'membership'
                  ? 'customerGroups.dialog.createMembershipNote'
                  : 'customerGroups.dialog.createNote'
            }${reservations ? '' : 'NoPrices'}`,
          )}
        </Typography>
      )}
    </AppDialog>
  )
}
