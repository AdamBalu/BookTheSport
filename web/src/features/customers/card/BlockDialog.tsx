import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useCustomerStandingBlock } from 'src/api/endpoints/customer-desk/customer-desk'
import { customerStandingBlockBodyReasonMax } from 'src/api/zod/customer-desk/customer-desk.zod'
import { AdminNote } from 'src/components/AdminNote'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { PersonSummary } from 'src/components/group-membership/PersonSummary'
import { InfoIcon } from 'src/components/icons/icons'
import { formatPhone } from 'src/utils/phone'

import { blockSchema, type BlockValues } from './card.schema'
import { useBlockCopy } from './useBlockCopy'
import { useCardCopy } from './useCardCopy'
import { useCardFeedback } from './useCardFeedback'

import type { CustomerCardDto } from 'src/api/model'

type BlockDialogProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

// G-C8: block online booking with a staff-internal reason; the desk keeps serving the customer (CUS-7).
export const BlockDialog = ({ card, open, onClose }: BlockDialogProps) => {
  const { t } = useTranslation()
  const copy = useCardCopy()
  const feedback = useCardFeedback(card.id)
  const block = useCustomerStandingBlock()
  const blockCopy = useBlockCopy()
  const { control, handleSubmit, reset } = useForm<BlockValues>({
    resolver: zodResolver(blockSchema),
    defaultValues: { reason: '' },
  })
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit(({ reason }) => {
    block.mutate({ customerId: card.id, data: { reason: reason.trim() } }, feedback(blockCopy.blocked, close))
  })
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={blockCopy.title}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('customerCard.block.submit')}
      submitting={block.isPending}
      closeDisabled={block.isPending}
    >
      <PersonSummary
        name={`${card.firstName} ${card.lastName}`}
        caption={copy.join(card.phoneE164 && formatPhone(card.phoneE164), card.email)}
      />
      <FormTextField
        control={control}
        name="reason"
        label={t('customerCard.block.reason')}
        multiline="short"
        maxLength={customerStandingBlockBodyReasonMax}
        hint={t('customerCard.block.reasonHint')}
        onSurface
      />
      <AdminNote tone="accent">
        <InfoIcon />
        <Typography variant="inherit" component="p">
          {blockCopy.note}
        </Typography>
      </AdminNote>
    </AppDialog>
  )
}
