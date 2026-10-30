import { IconButton } from '@mui/material'

import { DotsIcon } from './icons/icons'

type RowMenuButtonProps = { label: string; menuId: string; open: boolean; onOpen: (anchor: HTMLElement) => void }

// The ⋯ button of a table row (mockup .icon-btn with i-dots) that opens the row's action menu.
export const RowMenuButton = ({ label, menuId, open, onOpen }: RowMenuButtonProps) => (
  <IconButton
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? menuId : undefined}
    onClick={(event) => {
      onOpen(event.currentTarget)
    }}
  >
    <DotsIcon />
  </IconButton>
)
