import { useTranslation } from 'react-i18next'

import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { SidebarWho } from 'src/components/SidebarWho'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

export const StaffWho = ({ className, compact }: { className?: string; compact?: boolean }) => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useMe().data
  if (!me?.staff) return null
  return (
    <SidebarWho
      className={className}
      compact={compact}
      initials={initials(me.account.firstName, me.account.lastName)}
      name={shortName(me.account.firstName, me.account.lastName, me.account.email)}
      role={
        me.staff.role === 'reception' && me.staff.canRefund
          ? `${t('staff.role.reception')} · ${t('staff.permission.refund')}`
          : t(`staff.role.${me.staff.role}`)
      }
      onSignOut={() => void signOut()}
    />
  )
}
