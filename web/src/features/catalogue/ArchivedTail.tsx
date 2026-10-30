import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChevronDownIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import { ArchivedButton } from './ResourcesView.styles'

import type { ReactNode } from 'react'

type ArchivedTailProps = { count: number; children: ReactNode }

// G5: archived items stay behind "Archivované (N)" (collapsed at first); they are never deleted.
export const ArchivedTail = ({ count, children }: ArchivedTailProps) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (count === 0) return null
  return (
    <>
      <ArchivedButton
        variant="text"
        size="small"
        aria-expanded={open}
        aria-controls={listId}
        endIcon={<ChevronDownIcon />}
        onClick={() => {
          setOpen((current) => !current)
        }}
      >
        {t('catalogue.archived', { count })}
      </ArchivedButton>
      {open && <ListSurface id={listId}>{children}</ListSurface>}
    </>
  )
}
