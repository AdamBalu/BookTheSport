import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import { useCentre } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { InfoIcon } from 'src/components/icons/icons'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { centreToday, formatLocalDate } from 'src/utils/localTime'

import { ExpiryField } from './ExpiryField'
import { grantSchema, type GrantValues } from './grant.schema'
import { PersonSummary } from './PersonSummary'
import { useGrantMembership } from './useGrantMembership'

type VerifyDocumentDialogProps = {
  customer: { id: string; name: string }
  // The desk-verified document group being verified, null while closed. `name` words it after the group (a check-in
  // reason); without it the customer card's student copy (G-C6) stands.
  group: { groupId: string; validUntil: string | null; name?: string } | null
  onSettled: () => void
  onDone?: () => void
  onClose: () => void
}

// G-C6 "Ověřit studenta" in v1 (D4): the card's expiry sets the group's validity (a renewal of the current membership),
// from the customer card and from a check-in result; no card number, no expiry e-mail until student-status.
export const VerifyDocumentDialog = ({ customer, group, onSettled, onDone, onClose }: VerifyDocumentDialogProps) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const today = centreToday(timezone)
  const { grant, pending } = useGrantMembership(customer.id, onSettled)
  const current = group?.validUntil ?? ''
  // The title outlives the close, so it does not change while the dialog fades out.
  const name = useLastNonNull(group)?.name
  const copyKey = name === undefined ? 'customerCard.verify' : 'checkIn.verify'
  const { control, handleSubmit } = useForm<GrantValues>({
    resolver: zodResolver(grantSchema),
    values: { groupId: group?.groupId ?? '', validUntil: current >= today ? current : '' },
  })
  const validUntil = useWatch({ control, name: 'validUntil' })
  const onSubmit = handleSubmit((values) => {
    grant({ groupId: values.groupId, validUntil: values.validUntil }, () => {
      onClose()
      onDone?.()
    })
  })
  return (
    <AppDialog
      open={group !== null}
      onClose={onClose}
      title={t(`${copyKey}.title`, { group: name })}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(`${copyKey}.submit`)}
      submitting={pending}
      submitDisabled={validUntil === ''}
      closeDisabled={pending}
    >
      <PersonSummary name={customer.name} caption={t(`${copyKey}.check`)} />
      <ExpiryField control={control} label={t(`${copyKey}.until`)} today={today} />
      {validUntil !== '' && (
        <CaptionNote>
          <InfoIcon />
          {t(`${copyKey}.note`, { group: name, date: formatLocalDate(validUntil, i18n.language, true) })}
        </CaptionNote>
      )}
    </AppDialog>
  )
}
