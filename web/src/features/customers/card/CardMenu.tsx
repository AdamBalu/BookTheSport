import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { hasStaffRole } from 'src/auth/staffRole'
import { LockIcon, ShieldIcon, UsersIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'

import { useStandingActions } from './useStandingActions'

import type { CustomerCardDto } from 'src/api/model'

type CardMenuProps = { card: CustomerCardDto; onBlock: () => void; onMerge: () => void }

// G-C8, G-C9: the header's ⋯ menu: merge with a possible duplicate (while there is one), block or unblock online
// booking (reception and up), allow or withdraw pay later (centre admins).
export const CardMenu = ({ card, onBlock, onMerge }: CardMenuProps) => {
  const { t } = useTranslation()
  const menuId = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { unblock, setPayLater } = useStandingActions(card.id)
  const admin = card.viewer.role !== null && hasStaffRole(card.viewer.role, 'centre_admin')
  const close = () => {
    setAnchor(null)
  }
  return (
    <>
      <RowMenuButton label={t('customerCard.menu.label')} menuId={menuId} open={anchor !== null} onOpen={setAnchor} />
      <ListMenu
        id={menuId}
        menuWidth={mockupTokens.customerCard.menuWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {card.duplicates.length > 0 && (
          <MenuItem
            onClick={() => {
              close()
              onMerge()
            }}
          >
            <UsersIcon />
            {t('customerCard.menu.merge')}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            close()
            if (card.blocked) unblock()
            else onBlock()
          }}
        >
          <LockIcon />
          {t(card.blocked ? 'customerCard.menu.unblock' : 'customerCard.menu.block')}
        </MenuItem>
        {admin && (
          <MenuItem
            onClick={() => {
              close()
              setPayLater(!card.trustedPayLater)
            }}
          >
            <ShieldIcon />
            {t(card.trustedPayLater ? 'customerCard.menu.untrust' : 'customerCard.menu.trust')}
          </MenuItem>
        )}
      </ListMenu>
    </>
  )
}
