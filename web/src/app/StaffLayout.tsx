import { useEffect } from 'react'
import { useMatch, useNavigate } from 'react-router'

import { useMe } from 'src/auth/useMe'
import { focusCustomerSearch } from 'src/components/customer-search/customerSearchShortcut'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { Main, Shell, Sidebar, SideLinks } from 'src/components/SidebarShell.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'

import { CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from './routes'
import { SidebarLogo } from './StaffLayout.styles'
import { StaffNav } from './StaffNav'
import { StaffPhoneBar } from './StaffPhoneBar'
import { StaffWho } from './StaffWho'

// Staff shell (screen-admin-staff): sidebar with the sections the role may open, who is signed in, sign-out; on a phone
// the same behind a menu button, since the phone frames draw no navigation above the page.
export const StaffLayout = () => {
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const phone = useSheetLayout()
  const navigate = useNavigate()
  // The calendar has more to show than any wide window holds, so it alone goes past the pages' width cap.
  const calendar = useMatch(RECEPTION_CALENDAR_ROUTE) !== null
  // "/" focuses the customer search from any staff screen; without one mounted it opens the customers page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (focusCustomerSearch(event) === 'missing') void navigate(CUSTOMERS_ROUTE)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [navigate])
  return (
    <Shell>
      {phone ? (
        <StaffPhoneBar />
      ) : (
        <Sidebar>
          <SidebarLogo />
          <SideLinks>
            <StaffNav />
          </SideLinks>
          <StaffWho />
        </Sidebar>
      )}
      <Main uncapped={calendar}>
        <ShellOutlet />
      </Main>
    </Shell>
  )
}
