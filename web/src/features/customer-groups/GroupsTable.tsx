import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { TableFrame } from 'src/components/DataTable.styles'
import { EditIcon, MembershipIcon, ShieldIcon, UserIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { groupValidityText } from './customerGroups.format'
import { JoinRule, Table } from './CustomerGroupsView.styles'

import type { CustomerGroupDto } from 'src/api/model'

const JOIN_BADGE = {
  desk_verified: { tone: 'accent', Icon: ShieldIcon },
  membership: { tone: 'accent', Icon: MembershipIcon },
  manual: { tone: 'neutral', Icon: UserIcon },
} as const

type GroupsTableProps = { groups: CustomerGroupDto[]; onEdit: (group: CustomerGroupDto) => void }

const JoinRuleCell = ({ group }: { group: CustomerGroupDto }) => {
  const { t } = useTranslation()
  if (group.joinRule === 'automatic') return <td>{t('customerGroups.joinRule.automatic')}</td>
  const { tone, Icon } = JOIN_BADGE[group.joinRule]
  return (
    <td>
      <JoinRule>
        <StatusBadge tone={tone}>
          <Icon />
          {t(`customerGroups.joinRule.${group.joinRule}`)}
        </StatusBadge>
        <Typography variant="caption">{t(`customerGroups.joinCaption.${group.joinRule}`)}</Typography>
      </JoinRule>
    </td>
  )
}

// The groups of screen-admin-customer-groups, default first: the way in, the validity rule, today's members; the
// default group has no edit button (it is locked).
export const GroupsTable = ({ groups, onEdit }: GroupsTableProps) => {
  const { t, i18n } = useTranslation()
  const count = new Intl.NumberFormat(i18n.language)
  return (
    <TableFrame>
      <Table aria-label={t('customerGroups.title')}>
        <thead>
          <tr>
            <th scope="col">{t('customerGroups.column.name')}</th>
            <th scope="col">{t('customerGroups.column.joinRule')}</th>
            <th scope="col">{t('customerGroups.column.validity')}</th>
            <th scope="col" className="num">
              {t('customerGroups.column.members')}
            </th>
            <th scope="col" aria-label={t('customerGroups.column.actions')} />
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.id}>
              <td>
                <Typography variant="subtitle1">{group.name}</Typography>
                {group.isDefault && (
                  <Typography variant="caption" component="p">
                    {t('customerGroups.default')}
                  </Typography>
                )}
              </td>
              <JoinRuleCell group={group} />
              <td className={group.isDefault ? 'muted' : undefined}>{groupValidityText(group, i18n.language, t)}</td>
              <td className="num">{count.format(group.memberCount)}</td>
              <td className="action">
                {!group.isDefault && (
                  <IconButton
                    aria-label={t('customerGroups.edit', { name: group.name })}
                    onClick={() => {
                      onEdit(group)
                    }}
                  >
                    <EditIcon />
                  </IconButton>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </TableFrame>
  )
}
