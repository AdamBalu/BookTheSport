import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { MenuItem, Typography } from '@mui/material'

import { useActivitiesArchive, useActivitiesRestore } from 'src/api/endpoints/catalogue/catalogue'
import { mockupTokens } from 'src/app/tokens'
import { DownloadIcon, EditIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'
import { errorMessageKey } from 'src/utils/apiError'

import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto } from 'src/api/model'

type ActivityHeaderProps = { activity: ActivityDto; onRename: () => void }

// G2: the selected sport's name with its ⋯ menu (Přejmenovat, Archivovat; Obnovit on an archived sport).
export const ActivityHeader = ({ activity, onRename }: ActivityHeaderProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCatalogueRefresh()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const archived = activity.archivedAt !== null
  const archive = useActivitiesArchive()
  const restore = useActivitiesRestore()
  const close = () => {
    setAnchor(null)
  }
  const toggleArchive = () => {
    close()
    const mutation = archived ? restore : archive
    mutation.mutate(
      { activityId: activity.id },
      {
        onSuccess: (saved) => {
          const key = archived ? 'catalogue.activity.restored' : 'catalogue.activity.archived'
          enqueueSnackbar(t(key, { name: saved.name }), { variant: 'success' })
        },
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: () => {
          refresh({ activityIds: [activity.id] })
        },
      },
    )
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
        <MenuItem onClick={toggleArchive}>
          <DownloadIcon />
          {t(archived ? 'catalogue.restore' : 'catalogue.archive')}
        </MenuItem>
      </ListMenu>
    </PageHeader>
  )
}
