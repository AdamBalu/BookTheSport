import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AdminNote } from 'src/components/AdminNote'
import { Button } from 'src/components/Button'
import { LockIcon } from 'src/components/icons/icons'

import { type ListLock, lockText } from './priceLists.format'
import { LockNoteText } from './PriceListsView.styles'

type ListLockNoteProps = { lock: ListLock; onOpen: (listId: string) => void }

// G6 archived: the lock note in the right column ("Archivovaný ceník už neplatí a nejde upravit…"); an ended list
// and a list another one replaces say why they are read-only too, the latter with a way to its successor.
export const ListLockNote = ({ lock, onOpen }: ListLockNoteProps) => {
  const { t, i18n } = useTranslation()
  const text = lockText(lock, t, i18n.language)
  return (
    <AdminNote tone="accent">
      <LockIcon />
      <LockNoteText>
        <Typography variant="inherit" component="p">
          {text}
        </Typography>
        {lock.kind === 'superseded' && (
          <Button
            variant="text"
            size="small"
            onClick={() => {
              onOpen(lock.successor.id)
            }}
          >
            {t('priceLists.lock.open', { name: lock.successor.name })}
          </Button>
        )}
      </LockNoteText>
    </AdminNote>
  )
}
