import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { DownloadIcon, GiftIcon, LockIcon, ShieldIcon, UserIcon, UsersIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'

import { mayExport } from '../mayExport'
import { DangerItem } from './CustomerCardView.styles'
import { useCustomerDataDownload } from './useCustomerDataDownload'
import { useStandingActions } from './useStandingActions'

import type { CustomerCardDto } from 'src/api/model'

type CardMenuProps = {
  card: CustomerCardDto
  onSellVoucher: () => void
  onBlock: () => void
  onMerge: () => void
  onAnonymise: () => void
}

// G-C8, G-C9: the header's ⋯ menu: merge with a possible duplicate (while there is one), block or unblock online
// booking (reception and up), allow or withdraw pay later (centre admins). G-D3: download the customer's data (Export
// permission), anonymise (centre admins). G-V9: "Prodat poukaz" opens the sale dialog preset to a voucher (D4).
export const CardMenu = ({ card, onSellVoucher, onBlock, onMerge, onAnonymise }: CardMenuProps) => {
  const { t } = useTranslation()
  const menuId = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { unblock, setPayLater } = useStandingActions(card.id)
  const admin = card.viewer.role !== null && hasStaffRole(card.viewer.role, 'centre_admin')
  const canExport = mayExport(useMe().data?.staff)
  const download = useCustomerDataDownload(card.id)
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
        <MenuItem
          onClick={() => {
            close()
            onSellVoucher()
          }}
        >
          <GiftIcon />
          {t('productSale.sellVoucher')}
        </MenuItem>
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
        {canExport && (
          <MenuItem
            onClick={() => {
              close()
              void download()
            }}
          >
            <DownloadIcon />
            {t('customerCard.menu.download')}
          </MenuItem>
        )}
        {admin && (
          <MenuItem
            onClick={() => {
              close()
              onAnonymise()
            }}
          >
            <DangerItem>
              <UserIcon />
              {t('customerCard.menu.anonymise')}
            </DangerItem>
          </MenuItem>
        )}
      </ListMenu>
    </>
  )
}
