import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCustomerGroupsRestore } from 'src/api/endpoints/customer-groups/customer-groups'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { Button } from 'src/components/Button'
import { GroupIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { errorMessageKey } from 'src/utils/apiError'

import { archivedCaption } from './customerGroups.format'
import { ArchivedRow } from './CustomerGroupsView.styles'
import { useGroupsRefresh } from './useGroupsRefresh'

import type { CustomerGroupDto } from 'src/api/model'

// G10: archived groups behind "Archivované (N)", each with "Obnovit"; the caption says what archiving means.
export const ArchivedGroups = ({ groups }: { groups: CustomerGroupDto[] }) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useGroupsRefresh()
  const restore = useCustomerGroupsRestore()
  if (groups.length === 0) return null
  return (
    <>
      <ArchivedTail count={groups.length}>
        {groups.map((group) => (
          <ArchivedRow key={group.id}>
            <GroupIcon />
            <div>
              <Typography variant="subtitle1">{group.name}</Typography>
              <Typography variant="caption" component="p">
                {archivedCaption(group, i18n.language, t)}
              </Typography>
            </div>
            <StatusBadge tone="neutral">{t('customerGroups.archivedBadge')}</StatusBadge>
            <Button
              variant="text"
              size="small"
              aria-label={t('customerGroups.restoreLabel', { name: group.name })}
              loading={restore.isPending && restore.variables.groupId === group.id}
              onClick={() => {
                restore.mutate(
                  { groupId: group.id },
                  {
                    onSuccess: (restored) => {
                      enqueueSnackbar(t('customerGroups.restored', { name: restored.name }), { variant: 'success' })
                    },
                    onError: (error) => {
                      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
                    },
                    onSettled: () => {
                      refresh(group.id)
                    },
                  },
                )
              }}
            >
              {t('customerGroups.restore')}
            </Button>
          </ArchivedRow>
        ))}
      </ArchivedTail>
      <Typography variant="caption" component="p">
        {t('customerGroups.archivedNote')}
      </Typography>
    </>
  )
}
