import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'

import { CornerMenu } from './CustomerCardView.styles'

type HoldingMenuProps = {
  name: string
  // "Vrátit a zrušit", where the holding can be voided; "Upravit vstupy", for an admin on a pass.
  onVoid?: () => void
  // From the old system: its void returns nothing, so the item says so.
  imported?: boolean
  onAdjust?: () => void
}

// G-V9: a holding's ⋯ on the raised surface. Nothing to offer, no button.
export const HoldingMenu = ({ name, onVoid, imported = false, onAdjust }: HoldingMenuProps) => {
  const { t } = useTranslation()
  const menuId = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (!onVoid && !onAdjust) return null
  const pick = (action: () => void) => () => {
    setAnchor(null)
    action()
  }
  return (
    <CornerMenu>
      <RowMenuButton label={t('holdings.menu', { name })} menuId={menuId} open={anchor !== null} onOpen={setAnchor} />
      <ListMenu
        id={menuId}
        menuWidth={mockupTokens.customerCard.menuWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => {
          setAnchor(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {onVoid && (
          <MenuItem onClick={pick(onVoid)}>
            {t(imported ? 'holdings.void.importedTitle' : 'holdings.void.title')}
          </MenuItem>
        )}
        {onAdjust && <MenuItem onClick={pick(onAdjust)}>{t('holdings.adjust.title')}</MenuItem>}
      </ListMenu>
    </CornerMenu>
  )
}
