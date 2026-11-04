import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ChevronDownIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import { DisclosureButton } from './DisclosureButton'

import type { ReactNode } from 'react'

type ArchivedTailProps = { count: number; holdsSelection?: boolean; label?: string; children: ReactNode }

// Archived items stay behind "Archivované (N)" (collapsed at first); they are never deleted. A tail holding the
// selected item stays open, so the selection never hides.
export const ArchivedTail = ({ count, holdsSelection = false, label, children }: ArchivedTailProps) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const shown = open || holdsSelection
  if (count === 0) return null
  return (
    <>
      <DisclosureButton
        variant="text"
        size="small"
        aria-expanded={shown}
        aria-controls={listId}
        endIcon={<ChevronDownIcon />}
        disabled={holdsSelection}
        onClick={() => {
          setOpen((current) => !current)
        }}
      >
        {label ?? t('common.archived', { count })}
      </DisclosureButton>
      {shown && <ListSurface id={listId}>{children}</ListSurface>}
    </>
  )
}
