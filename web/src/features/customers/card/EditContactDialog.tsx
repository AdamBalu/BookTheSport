import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'

import { useCustomerContactUpdate } from 'src/api/endpoints/customer-desk/customer-desk'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { PersonSummary } from 'src/components/group-membership/PersonSummary'
import { InfoIcon } from 'src/components/icons/icons'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { contactBody, contactSchema, type ContactValues, toContactValues } from './card.schema'
import { useCardRefresh } from './useCardRefresh'

import type { CustomerCardDto } from 'src/api/model'

type EditContactDialogProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

const FIELD_OF: Partial<Record<string, keyof ContactValues>> = {
  EMAIL_TAKEN: 'email',
  INVALID_PHONE: 'phone',
}

// G-C10: a desk profile's name, phone and e-mail; an account profile's phone only (the customer owns the rest, §2.7).
export const EditContactDialog = ({ card, open, onClose }: EditContactDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCardRefresh(card.id)
  const update = useCustomerContactUpdate()
  const { control, handleSubmit, reset, setError } = useForm<ContactValues>({
    resolver: zodResolver(contactSchema),
    values: toContactValues(card),
  })
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    const data = contactBody(values, card)
    if (Object.keys(data).length === 0) {
      close()
      return
    }
    update.mutate(
      { customerId: card.id, data },
      {
        onSuccess: () => {
          enqueueSnackbar(t('customerCard.toast.contactSaved'), { variant: 'success' })
          close()
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          const field = code === null ? undefined : FIELD_OF[code]
          if (field) setError(field, { message: `errors.${String(code)}` }, { shouldFocus: true })
          else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: refresh,
      },
    )
  })
  const phone = (
    <FormTextField
      control={control}
      name="phone"
      type="tel"
      inputMode="tel"
      label={t('customerCard.contact.phone')}
      autoComplete="off"
      onSurface
    />
  )
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('customerCard.contact.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('common.action.save')}
      submitting={update.isPending}
      closeDisabled={update.isPending}
    >
      {card.hasAccount ? (
        <>
          <PersonSummary name={`${card.firstName} ${card.lastName}`} caption={card.email ?? ''} />
          {phone}
          <CaptionNote>
            <InfoIcon />
            {t('customerCard.contact.ownedByAccount')}
          </CaptionNote>
        </>
      ) : (
        <>
          <Grid2 stackOnPhone>
            <FormTextField
              control={control}
              name="firstName"
              label={t('customerCard.contact.firstName')}
              autoComplete="off"
              onSurface
            />
            <FormTextField
              control={control}
              name="lastName"
              label={t('customerCard.contact.lastName')}
              autoComplete="off"
              onSurface
            />
          </Grid2>
          <Grid2 stackOnPhone>
            {phone}
            <FormTextField
              control={control}
              name="email"
              type="email"
              inputMode="email"
              label={t('customerCard.contact.email')}
              autoComplete="off"
              onSurface
            />
          </Grid2>
        </>
      )}
    </AppDialog>
  )
}
