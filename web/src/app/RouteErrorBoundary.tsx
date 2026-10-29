import { useEffect } from 'react'
import { useRouteError } from 'react-router'
import * as Sentry from '@sentry/react'

import { ErrorView } from 'src/components/ErrorView'

// The router catches render errors in routes before any outer boundary sees them; report them here.
export const RouteErrorBoundary = () => {
  const error = useRouteError()
  useEffect(() => {
    Sentry.captureException(error)
  }, [error])
  return <ErrorView />
}
