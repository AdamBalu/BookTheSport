import { useState } from 'react'
import { Typography } from '@mui/material'

import { useCustomerNotesDelete } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'

import { ConfirmDialog } from './ConfirmDialog'
import { FlatCard, Grow, NoteText } from './CustomerCardView.styles'
import { RemoveMenu } from './RemoveMenu'
import { useCardCopy } from './useCardCopy'
import { useCardFeedback } from './useCardFeedback'

import type { CustomerNoteDto } from 'src/api/model'

type NoteCardProps = { customerId: string; note: CustomerNoteDto; staff: boolean }

// One staff note (G-C11): the text as typed, who and when; its author or a centre admin deletes it, confirmed first.
export const NoteCard = ({ customerId, note, staff }: NoteCardProps) => {
  const copy = useCardCopy()
  const { t } = copy
  const feedback = useCardFeedback(customerId)
  const remove = useCustomerNotesDelete()
  const [confirming, setConfirming] = useState(false)
  const confirmDelete = () => {
    remove.mutate(
      { customerId, noteId: note.id },
      feedback(t('customerCard.toast.noteDeleted'), () => {
        setConfirming(false)
      }),
    )
  }
  return (
    <FlatCard top>
      <Grow>
        <NoteText variant="body1">{note.text}</NoteText>
        <Typography variant="caption" component="p">
          {copy.join(copy.staff(note.authorName), copy.instantDate(note.createdAt))}
        </Typography>
      </Grow>
      {staff && note.deletable && (
        <>
          <RemoveMenu
            label={t('customerCard.notes.menu')}
            itemLabel={t('customerCard.notes.delete')}
            menuWidth={mockupTokens.customerCard.noteMenuWidth}
            onSelect={() => {
              setConfirming(true)
            }}
          />
          <ConfirmDialog
            open={confirming}
            title={t('customerCard.notes.deleteTitle')}
            body={t('customerCard.notes.deleteBody', { text: note.text })}
            confirmLabel={t('customerCard.notes.deleteConfirm')}
            pending={remove.isPending}
            onConfirm={confirmDelete}
            onClose={() => {
              setConfirming(false)
            }}
          />
        </>
      )}
    </FlatCard>
  )
}
