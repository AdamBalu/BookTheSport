import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem, Typography } from '@mui/material'

import { DownloadIcon, HistoryIcon, MailIcon } from 'src/components/icons/icons'
import { RowMenuButton } from 'src/components/RowMenuButton'

import { RowMenu, TwoLines } from './CentresView.styles'

import type { PlatformCentreDto } from 'src/api/model'

type CentreRowMenuProps = {
  centre: PlatformCentreDto
  onExport?: () => void
  onRestore?: () => void
  onInvite: () => void
}

// The ⋯ menu of a centre row (design §9): export, restore (a suspended centre only) and, while the centre has no
// active administrator, an invitation. Export and restore stay disabled until their handlers are passed (T8).
export const CentreRowMenu = ({ centre, onExport, onRestore, onInvite }: CentreRowMenuProps) => {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const suspended = centre.status === 'suspended'
  const close = () => {
    setAnchor(null)
  }
  const pick = (action: () => void) => () => {
    close()
    action()
  }
  return (
    <>
      <RowMenuButton
        label={t('platform.centres.menu.label', { name: centre.name })}
        menuId={menuId}
        open={anchor !== null}
        onOpen={setAnchor}
      />
      <RowMenu
        id={menuId}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem disabled={!onExport} onClick={onExport && pick(onExport)}>
          <DownloadIcon />
          {t('platform.centres.menu.export')}
        </MenuItem>
        <MenuItem disabled={!onRestore || !suspended} onClick={onRestore && pick(onRestore)}>
          <HistoryIcon />
          <TwoLines>
            {t('platform.centres.menu.restore')}
            {!suspended && <Typography variant="caption">{t('platform.centres.menu.restoreHint')}</Typography>}
          </TwoLines>
        </MenuItem>
        {centre.adminStatus !== 'active' && (
          <MenuItem onClick={pick(onInvite)}>
            <MailIcon />
            {t('platform.centres.menu.invite')}
          </MenuItem>
        )}
      </RowMenu>
    </>
  )
}
