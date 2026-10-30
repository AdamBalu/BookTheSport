import { useId, useState } from 'react'
import { MenuItem } from '@mui/material'

import { CloseIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'

import { CornerMenu, DangerItem } from './CustomerCardView.styles'

type RemoveMenuProps = { label: string; itemLabel: string; menuWidth: number; onSelect: () => void }

// A row's ⋯ in its corner with its one removal in the danger colour (G-C6 "Odebrat ze skupiny", G-C11 "Smazat
// poznámku").
export const RemoveMenu = ({ label, itemLabel, menuWidth, onSelect }: RemoveMenuProps) => {
  const menuId = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <CornerMenu>
      <RowMenuButton label={label} menuId={menuId} open={anchor !== null} onOpen={setAnchor} />
      <ListMenu
        id={menuId}
        menuWidth={menuWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => {
          setAnchor(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem
          onClick={() => {
            setAnchor(null)
            onSelect()
          }}
        >
          <DangerItem>
            <CloseIcon />
            {itemLabel}
          </DangerItem>
        </MenuItem>
      </ListMenu>
    </CornerMenu>
  )
}
