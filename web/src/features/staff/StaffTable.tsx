import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { Avatar } from 'src/components/Avatar'
import { TableFrame } from 'src/components/DataTable.styles'
import { UserIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { hasLogin, lastSignInLabel, shortDate, staffInitials, staffName, type StaffWithLogin } from './staff.format'
import { StaffRowMenu } from './StaffRowMenu'
import { Badges, Person, Table } from './StaffView.styles'

import type { StaffMemberDto } from 'src/api/model'

type StaffTableProps = { members: StaffMemberDto[]; selfId: string | null; onEdit: (member: StaffWithLogin) => void }

const Permissions = ({ member }: { member: StaffMemberDto }) => {
  const { t } = useTranslation()
  if (member.role === 'centre_admin') return <Typography variant="caption">{t('staff.permission.all')}</Typography>
  const granted = [
    member.canRefund && t('staff.permission.refund'),
    member.canExport && t('staff.permission.export'),
  ].filter((label) => label !== false)
  if (granted.length === 0) return <Typography variant="caption">{t('staff.permission.none')}</Typography>
  return (
    <Badges>
      {granted.map((label) => (
        <StatusBadge key={label} tone="neutral">
          {label}
        </StatusBadge>
      ))}
    </Badges>
  )
}

const TwoFactor = ({ member }: { member: StaffMemberDto }) => {
  const { t } = useTranslation()
  if (member.deactivatedAt !== null) return <StatusBadge tone="neutral">{t('staff.status.deactivated')}</StatusBadge>
  if (member.twoFactorActive) return <StatusBadge tone="done">{t('staff.status.active')}</StatusBadge>
  return <StatusBadge tone="pending">{t('staff.status.pending')}</StatusBadge>
}

const LastSignIn = ({ member }: { member: StaffMemberDto }) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  if (member.lastSignInAt) {
    return <td className="tnum">{lastSignInLabel(member.lastSignInAt, timezone, i18n.language, t)}</td>
  }
  if (member.twoFactorActive) return <td className="muted">{t('staff.lastSignIn.never')}</td>
  return (
    <td className="muted">
      {member.invitationSentAt
        ? t('staff.lastSignIn.invited', { date: shortDate(member.invitationSentAt, timezone, i18n.language) })
        : t('staff.lastSignIn.notInvited')}
    </td>
  )
}

// G-D5: a deactivated member whose login is gone: no e-mail, no sign-in, no ⋯ (the api refuses reactivation too).
const ErasedRow = ({ member }: { member: StaffMemberDto }) => {
  const { t } = useTranslation()
  return (
    <tr className="deactivated">
      <td>
        <Person>
          <Avatar aria-hidden>
            <UserIcon />
          </Avatar>
          <Typography variant="subtitle1">{t('staff.erased')}</Typography>
        </Person>
      </td>
      <td>{t(`staff.role.${member.role}`)}</td>
      <td>
        <Typography variant="caption">{t('staff.permission.none')}</Typography>
      </td>
      <td>
        <StatusBadge tone="neutral">{t('staff.status.deactivated')}</StatusBadge>
      </td>
      <td className="muted">{t('staff.lastSignIn.none')}</td>
      <td />
    </tr>
  )
}

// The staff list of screen-admin-staff: who, role, extra permissions, two-factor state, last sign-in, actions.
export const StaffTable = ({ members, selfId, onEdit }: StaffTableProps) => {
  const { t } = useTranslation()
  return (
    <TableFrame>
      <Table aria-label={t('staff.title')}>
        <thead>
          <tr>
            <th scope="col">{t('staff.column.name')}</th>
            <th scope="col">{t('staff.column.role')}</th>
            <th scope="col">{t('staff.column.permissions')}</th>
            <th scope="col">{t('staff.column.twoFactor')}</th>
            <th scope="col">{t('staff.column.lastSignIn')}</th>
            <th scope="col" aria-label={t('staff.column.actions')} />
          </tr>
        </thead>
        <tbody>
          {members.map((member) =>
            !hasLogin(member) ? (
              <ErasedRow key={member.id} member={member} />
            ) : (
              <tr key={member.id} className={member.deactivatedAt === null ? undefined : 'deactivated'}>
                <td>
                  <Person>
                    <Avatar aria-hidden>{staffInitials(member)}</Avatar>
                    <div>
                      <Typography variant="subtitle1">{staffName(member)}</Typography>
                      {member.firstName && member.lastName && (
                        <Typography variant="caption" component="p">
                          {member.email}
                        </Typography>
                      )}
                    </div>
                  </Person>
                </td>
                <td>{t(`staff.role.${member.role}`)}</td>
                <td>
                  <Permissions member={member} />
                </td>
                <td>
                  <TwoFactor member={member} />
                </td>
                <LastSignIn member={member} />
                <td>
                  <StaffRowMenu member={member} self={member.id === selfId} onEdit={onEdit} />
                </td>
              </tr>
            ),
          )}
        </tbody>
      </Table>
    </TableFrame>
  )
}
