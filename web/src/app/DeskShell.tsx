import { RequireStaff } from 'src/auth/RequireStaff'
import { useMe } from 'src/auth/useMe'
import { useLastNonNull } from 'src/components/useLastNonNull'

import { StaffLayout } from './StaffLayout'
import { SupportLayout } from './SupportLayout'

// The desk's shell: staff get the staff layout (behind the staff guard); platform support with an active grant at
// this centre, and no staff membership here, gets the read-only support layout. The grant is remembered for the
// session, so its end shows "Přístup podpory skončil" rather than "not found".
export const DeskShell = () => {
  const me = useMe().data
  const supportOnly = me?.staff === null
  const support = useLastNonNull(supportOnly ? me.support : null)
  if (supportOnly && support !== null)
    return <SupportLayout validUntil={support.validUntil} ended={me.support === null} />
  return (
    <RequireStaff minRole="reception">
      <StaffLayout />
    </RequireStaff>
  )
}
