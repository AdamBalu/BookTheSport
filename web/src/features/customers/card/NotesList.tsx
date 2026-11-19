import { useState } from 'react'
import { Card, Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { NoteIcon, PlusIcon } from 'src/components/icons/icons'

import { isReadOnlyCard } from './customerCard.readOnly'
import { Block, BlockHead } from './CustomerCardView.styles'
import { NoteCard } from './NoteCard'
import { NoteComposer } from './NoteComposer'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

// G-C11: the staff notes, newest first; "Přidat" opens the inline composer (hidden while it is open). The card holds
// the newest 50; beyond them a caption says so (there is no route for the rest yet).
export const NotesList = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useCardCopy()
  const [composing, setComposing] = useState(false)
  const staff = !isReadOnlyCard(card)
  return (
    <Block>
      <BlockHead bare={!staff}>
        <Typography variant="subtitle1" component="h2">
          {t('customerCard.notes.title')}
        </Typography>
        {staff && !composing && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              setComposing(true)
            }}
          >
            {t('customerCard.notes.add')}
          </Button>
        )}
      </BlockHead>
      {composing && (
        <NoteComposer
          customerId={card.id}
          onClose={() => {
            setComposing(false)
          }}
        />
      )}
      {card.notes.length === 0 && !composing && (
        <Card>
          <EmptyBlock dense>
            <NoteIcon />
            <Typography variant="caption" component="p">
              {t(card.anonymisedAt === null ? 'customerCard.notes.none' : 'customerCard.notes.noneAnonymised')}
            </Typography>
          </EmptyBlock>
        </Card>
      )}
      {card.notes.map((note) => (
        <NoteCard key={note.id} customerId={card.id} note={note} staff={staff} />
      ))}
      {card.noteCount > card.notes.length && (
        <Typography variant="caption" component="p">
          {t('customerCard.notes.newest', { count: card.notes.length })}
        </Typography>
      )}
    </Block>
  )
}
