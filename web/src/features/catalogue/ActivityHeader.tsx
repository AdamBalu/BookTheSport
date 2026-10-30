import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { DownloadIcon, EditIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'

import type { ActivityDto } from 'src/api/model'

type ActivityHeaderProps = { activity: ActivityDto; onRename: () => void; onArchiveToggle: () => void }

// G2: the selected sport's name with its ⋯ menu (Přejmenovat, Archivovat; Obnovit on an archived sport).
export const ActivityHeader = ({ activity, onRename, onArchiveToggle }: ActivityHeaderProps) => {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const archived = activity.archivedAt !== null
  const close = () => {
    setAnchor(null)
  }
  return (
    <PageHeader>
      <TitleBlock>
        <Typography variant="h2">{activity.name}</Typography>
      </TitleBlock>
      <RowMenuButton
        label={t('catalogue.activity.menu', { name: activity.name })}
        menuId={menuId}
        open={anchor !== null}
        onOpen={setAnchor}
      />
      <ListMenu
        id={menuId}
        menuWidth={mockupTokens.catalogue.menuWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem
          onClick={() => {
            close()
            onRename()
          }}
        >
          <EditIcon />
          {t('catalogue.activity.rename')}
        </MenuItem>
        <MenuItem
          onClick={() => {
            close()
            onArchiveToggle()
          }}
        >
          <DownloadIcon />
          {t(archived ? 'catalogue.restore' : 'catalogue.archive')}
        </MenuItem>
      </ListMenu>
    </PageHeader>
  )
}
