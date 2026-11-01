import { useEffect, useState } from 'react'

import { leavePage } from 'src/utils/leavePage'

// Sends the customer to the gateway's page. `leaving` holds the button until the page unloads; the back button can
// restore this page from the cache.
export const useLeaveForGateway = () => {
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false)
    }
    window.addEventListener('pageshow', restored)
    return () => {
      window.removeEventListener('pageshow', restored)
    }
  }, [])
  return {
    leaving,
    leave: (redirectUrl: string) => {
      setLeaving(true)
      leavePage(redirectUrl)
    },
  }
}
