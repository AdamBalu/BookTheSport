import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button } from '@mui/material'

import { useCustomerNotesCreate } from 'src/api/endpoints/customer-desk/customer-desk'
import { customerNotesCreateBodyTextMax } from 'src/api/zod/customer-desk/customer-desk.zod'
import { Actions } from 'src/components/AppDialog.styles'
import { FormTextField } from 'src/components/form/FormTextField'
import { StackCard } from 'src/components/StackCard'

import { noteSchema, type NoteValues } from './card.schema'
import { useCardFeedback } from './useCardFeedback'

type NoteComposerProps = { customerId: string; onClose: () => void }

// G-C11: the inline composer, a plain-text note of up to 500 characters with its counter.
export const NoteComposer = ({ customerId, onClose }: NoteComposerProps) => {
  const { t } = useTranslation()
  const feedback = useCardFeedback(customerId)
  const create = useCustomerNotesCreate()
  const { control, handleSubmit } = useForm<NoteValues>({
    resolver: zodResolver(noteSchema),
    defaultValues: { text: '' },
  })
  const onSubmit = handleSubmit(({ text }) => {
    create.mutate({ customerId, data: { text: text.trim() } }, feedback(t('customerCard.toast.noteAdded'), onClose))
  })
  return (
    <StackCard component="form" noValidate onSubmit={(event) => void onSubmit(event)}>
      <FormTextField
        control={control}
        name="text"
        label={t('customerCard.notes.new')}
        multiline="short"
        maxLength={customerNotesCreateBodyTextMax}
        onSurface
      />
      <Actions>
        <Button variant="text" size="small" onClick={onClose} disabled={create.isPending}>
          {t('common.action.cancel')}
        </Button>
        <Button type="submit" size="small" loading={create.isPending}>
          {t('customerCard.notes.save')}
        </Button>
      </Actions>
    </StackCard>
  )
}
