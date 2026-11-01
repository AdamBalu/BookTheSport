import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

import { focusRing } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { ChevronDownIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'

import type { ReactNode } from 'react'

type ArchivedTailProps = { count: number; holdsSelection?: boolean; label?: string; children: ReactNode }

// Mockup .btn.text.sm "Archivované (N)": left-aligned, its chevron turning while the tail is open.
const ArchivedButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  '& svg': { transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}` },
  '&[aria-expanded="true"] svg': { transform: 'rotate(180deg)' },
  ...focusRing(theme),
}))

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
      <ArchivedButton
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
      </ArchivedButton>
      {shown && <ListSurface id={listId}>{children}</ListSurface>}
    </>
  )
}
