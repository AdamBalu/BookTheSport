import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { InfoIcon } from 'src/components/icons/icons'

import { grantSchema, type GrantValues } from './card.schema'
import { ExpiryField } from './ExpiryField'
import { PersonSummary } from './PersonSummary'
import { useCardCopy } from './useCardCopy'
import { useGrantMembership } from './useGrantMembership'

import type { CustomerCardDto, CustomerMembershipDto } from 'src/api/model'

type VerifyDialogProps = { card: CustomerCardDto; membership: CustomerMembershipDto | null; onClose: () => void }

// G-C6 "Ověřit studenta" in v1 (D4): the card's expiry sets the student group's validity (a renewal of the current
// membership); no card number, no expiry e-mail until student-status.
export const VerifyDialog = ({ card, membership, onClose }: VerifyDialogProps) => {
  const { t } = useTranslation()
  const copy = useCardCopy()
  const { grant, pending } = useGrantMembership(card.id)
  const current = membership?.validUntil ?? ''
  const { control, handleSubmit } = useForm<GrantValues>({
    resolver: zodResolver(grantSchema),
    values: { groupId: membership?.groupId ?? '', validUntil: current >= copy.today ? current : '' },
  })
  const validUntil = useWatch({ control, name: 'validUntil' })
  const onSubmit = handleSubmit((values) => {
    grant({ groupId: values.groupId, validUntil: values.validUntil }, onClose)
  })
  return (
    <AppDialog
      open={membership !== null}
      onClose={onClose}
      title={t('customerCard.verify.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('customerCard.verify.submit')}
      submitting={pending}
      submitDisabled={validUntil === ''}
      closeDisabled={pending}
    >
      <PersonSummary card={card} caption={t('customerCard.verify.check')} />
      <ExpiryField control={control} label={t('customerCard.verify.until')} today={copy.today} />
      {validUntil !== '' && (
        <CaptionNote>
          <InfoIcon />
          {t('customerCard.verify.note', { date: copy.date(validUntil) })}
        </CaptionNote>
      )}
    </AppDialog>
  )
}
