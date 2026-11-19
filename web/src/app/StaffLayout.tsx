import { useEffect } from 'react'
import { useMatch, useNavigate } from 'react-router'

import { useMe } from 'src/auth/useMe'
import { focusCustomerSearch } from 'src/components/customer-search/customerSearchShortcut'
import { RailGrow } from 'src/components/rail/RailGrow'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { Main, Sidebar } from 'src/components/SidebarShell.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'

import { PreliveBanner } from './PreliveBanner'
import { CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from './routes'
import { SidebarLogo, StaffShell, StaffSideLinks } from './StaffLayout.styles'
import { StaffNav } from './StaffNav'
import { StaffNavToggle } from './StaffNavToggle'
import { StaffPhoneBar } from './StaffPhoneBar'
import { StaffWho } from './StaffWho'
import { TrialBanner } from './TrialBanner'
import { useSideLinksScroll } from './useSideLinksScroll'
import { useStaffRail } from './useStaffRail'

// Staff shell (screen-admin-staff): sidebar with the sections the role may open, who is signed in, sign-out; on a phone
// the same behind a menu button, since the phone frames draw no navigation above the page.
export const StaffLayout = () => {
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const phone = useSheetLayout()
  const { desktop, rail, toggle } = useStaffRail()
  const sideLinks = useSideLinksScroll()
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
    <StaffShell rail={rail}>
      {phone ? (
        <StaffPhoneBar />
      ) : (
        <Sidebar>
          <RailGrow enabled={rail}>
            <SidebarLogo rail={rail} />
            <StaffSideLinks ref={sideLinks.ref} data-rail-scroll rail={rail} {...sideLinks.edges}>
              <StaffNav rail={rail} />
            </StaffSideLinks>
            <StaffWho compact={rail} />
            {desktop && <StaffNavToggle rail={rail} onToggle={toggle} />}
          </RailGrow>
        </Sidebar>
      )}
      <Main uncapped={calendar}>
        <PreliveBanner />
        <TrialBanner />
        <ShellOutlet />
      </Main>
    </StaffShell>
  )
}
