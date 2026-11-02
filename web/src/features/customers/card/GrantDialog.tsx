import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { AdminNote } from 'src/components/AdminNote'
import { AppDialog } from 'src/components/AppDialog'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { ExpiryField } from 'src/components/group-membership/ExpiryField'
import { grantSchema, type GrantValues } from 'src/components/group-membership/grant.schema'
import { PersonSummary } from 'src/components/group-membership/PersonSummary'
import { useGrantMembership } from 'src/components/group-membership/useGrantMembership'
import { CalendarIcon, InfoIcon } from 'src/components/icons/icons'
import { validityText } from 'src/utils/groupValidity'
import { formatPhone } from 'src/utils/phone'

import { currentMembership, grantValidUntil } from './customerCard.groups'
import { FlatCard, Grow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'
import { useCardRefresh } from './useCardRefresh'

import type { CustomerCardDto } from 'src/api/model'

type GrantDialogProps = {
  card: CustomerCardDto
  groups: CustomerCardDto['grantableGroups']
  open: boolean
  onClose: () => void
}

const EMPTY: GrantValues = { groupId: '', validUntil: '' }

const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase() + text.slice(1)

// G-C6: add the customer to a group the viewer may grant (desk-verified, plus manual for a centre admin), with the
// validity the group's rule gives today, or the document's expiry; a group already held is renewed instead.
export const GrantDialog = ({ card, groups, open, onClose }: GrantDialogProps) => {
  const { t, i18n } = useTranslation()
  const copy = useCardCopy()
  const { grant, pending } = useGrantMembership(card.id, useCardRefresh(card.id))
  const { control, handleSubmit, reset, setError } = useForm<GrantValues>({
    resolver: zodResolver(grantSchema),
    defaultValues: EMPTY,
  })
  const groupId = useWatch({ control, name: 'groupId' })
  const group = groups.find((candidate) => candidate.groupId === groupId)
  const held = group && currentMembership(card, group.groupId)
  const computed = group && grantValidUntil(group.validity, copy.today)
  const byDocument = group?.validity.kind === 'document'
  const close = () => {
    reset(EMPTY)
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    if (byDocument && values.validUntil === '') {
      setError('validUntil', { message: 'validation.required' })
      return
    }
    grant({ groupId: values.groupId, ...(byDocument && { validUntil: values.validUntil }) }, close)
  })
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('customerCard.grant.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(held ? 'customerCard.grant.renew' : 'customerCard.grant.submit')}
      submitting={pending}
      submitDisabled={!group}
      closeDisabled={pending}
    >
      <PersonSummary
        name={`${card.firstName} ${card.lastName}`}
        caption={card.phoneE164 ? formatPhone(card.phoneE164) : (card.email ?? '')}
      />
      <FormSelectField
        control={control}
        name="groupId"
        label={t('customerCard.grant.group')}
        placeholder={t('customerCard.grant.pick')}
        options={groups.map((option) => ({
          value: option.groupId,
          label: option.name,
          caption: validityText(option.validity, i18n.language, t),
        }))}
        onSurface
      />
      {held && (
        <AdminNote tone="accent">
          <InfoIcon />
          <Typography variant="inherit" component="p">
            {held.validUntil
              ? t('customerCard.grant.heldUntil', { date: copy.date(held.validUntil) })
              : t('customerCard.grant.heldPermanent')}
          </Typography>
        </AdminNote>
      )}
      {group && byDocument && (
        <ExpiryField
          control={control}
          label={t(held ? 'customerCard.grant.renewUntil' : 'customerCard.grant.documentUntil')}
          today={copy.today}
        />
      )}
      {group && !byDocument && computed !== undefined && (
        <FlatCard>
          <CalendarIcon />
          <Grow>
            <Typography variant="subtitle1">
              {computed === null
                ? t('customerCard.grant.permanent')
                : t('customerCard.grant.validUntil', { date: copy.date(computed) })}
            </Typography>
            <Typography variant="caption" component="p">
              {t('customerCard.grant.rule', { rule: lowerFirst(validityText(group.validity, i18n.language, t)) })}
            </Typography>
          </Grow>
        </FlatCard>
      )}
    </AppDialog>
  )
}
