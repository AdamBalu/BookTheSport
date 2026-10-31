import { Navigate, useLocation } from 'react-router'

import { isSignInCallback } from 'src/auth/returnTo'
import { ErasureDoneToast } from 'src/features/account/ErasureDoneToast'
import { PublicHomeView } from 'src/features/public-site/PublicHomeView'

import { START_ROUTE } from './routes'

// "/" is the public home; a sign-in answer arriving there (the redirect URI is the origin) moves on to the start page
// with its query and fragment, where the callback finishes or its failure shows the retry.
export const HomeRoute = () => {
  const { search, hash } = useLocation()
  if (isSignInCallback(search, hash)) return <Navigate to={{ pathname: START_ROUTE, search, hash }} replace />
  return (
    <>
      <ErasureDoneToast />
      <PublicHomeView />
    </>
  )
}
