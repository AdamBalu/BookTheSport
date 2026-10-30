import { Outlet } from 'react-router'

import { InShellContext } from './inShellContext'

// A shell's routed page: a page-level state or spinner in it fills the rest of the main region, below the bars.
export const ShellOutlet = () => (
  <InShellContext value>
    <Outlet />
  </InShellContext>
)
