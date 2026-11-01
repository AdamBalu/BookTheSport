import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { CloseIcon, DownloadIcon, PlusIcon } from 'src/components/icons/icons'
import { ListMenu } from 'src/components/ListMenu.styles'
import { RowMenuButton } from 'src/components/RowMenuButton'
import { StatusBadge } from 'src/components/StatusBadge'

import { type ListState, STATE_TONE } from './priceLists.format'
import { PriceListSelect } from './PriceListSelect'
import { ListBarRow } from './PriceListsView.styles'

import type { PriceListSummaryDto } from 'src/api/model'

type ListBarProps = {
  lists: readonly PriceListSummaryDto[]
  listId: string
  state: ListState
  today: string
  save: { shown: boolean; disabled: boolean; saving: boolean; onSave: () => void }
  action: 'delete' | 'archive' | null
  onList: (listId: string) => void
  onNew: () => void
  onAction: () => void
}

// G6: the list dropdown, its state badge, "Uložit koncept" (a draft or an edited list), "Nový ceník", and the ⋯
// menu with "Smazat koncept" or "Archivovat ceník" (none on an archived list).
export const ListBar = ({ lists, listId, state, today, save, action, onList, onNew, onAction }: ListBarProps) => {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const close = () => {
    setAnchor(null)
  }
  return (
    <ListBarRow>
      <PriceListSelect lists={lists} value={listId} today={today} onChange={onList} />
      <StatusBadge tone={STATE_TONE[state]}>{t(`priceLists.state.${state}`)}</StatusBadge>
      {save.shown && (
        <Button variant="text" size="small" disabled={save.disabled} loading={save.saving} onClick={save.onSave}>
          {t('priceLists.saveDraft')}
        </Button>
      )}
      <span className="grow" />
      <Button variant="text" size="small" startIcon={<PlusIcon />} onClick={onNew}>
        {t('priceLists.new')}
      </Button>
      {action && (
        <>
          <RowMenuButton label={t('priceLists.menu')} menuId={menuId} open={anchor !== null} onOpen={setAnchor} />
          <ListMenu
            id={menuId}
            menuWidth={mockupTokens.priceLists.menuWidth}
            anchorEl={anchor}
            open={anchor !== null}
            onClose={close}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            <MenuItem
              onClick={() => {
                close()
                onAction()
              }}
            >
              {action === 'delete' ? <CloseIcon /> : <DownloadIcon />}
              {t(action === 'delete' ? 'priceLists.deleteDraft' : 'priceLists.archive')}
            </MenuItem>
          </ListMenu>
        </>
      )}
    </ListBarRow>
  )
}
