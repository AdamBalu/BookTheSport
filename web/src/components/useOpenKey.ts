import { useState } from 'react'

// One per open of a dialog: as a `key` it gives each open a fresh draft and its own `clientRequestId`, so a double tap
// answers with the first answer and the next open records anew.
export const useOpenKey = (open: boolean) => {
  const [opens, setOpens] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpens(opens + 1)
  }
  return opens
}
