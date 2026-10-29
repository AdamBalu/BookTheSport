import { useTranslation } from 'react-i18next'

import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { UserIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

// The staff shell's start page for a role without a screen of its own yet: who is signed in, and nothing more.
export const StaffHomeView = () => {
  const { t } = useTranslation()
  const centre = useCentre()
  const me = useMe().data
  const role = me?.staff ? t(`staff.role.${me.staff.role}`) : ''
  return (
    <StateView
      inline
      tone="accent"
      icon={<UserIcon />}
      title={t('staffHome.title')}
      message={t('staffHome.body', { role, centre: centre.name })}
    />
  )
}
