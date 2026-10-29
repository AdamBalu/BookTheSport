import { useAuth } from 'react-oidc-context'

import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { CentreLogo } from 'src/components/CentreLogo'
import { ErrorView } from 'src/components/ErrorView'
import { PhoneAppBar } from 'src/components/PhoneAppBar'

import { CentreTextLinks } from './CentreTextLinks'
import { PublicHomeDetails } from './PublicHomeDetails'
import { PublicHomeHero } from './PublicHomeHero'
import { PublicHomeSkeleton } from './PublicHomeSkeleton'
import { BarSignIn } from './PublicHomeView.styles'

// screen-public-home with only the data a centre has (design §1): no activity or opening-hours sections yet.
export const PublicHomeView = () => {
  const auth = useAuth()
  const site = usePublicSiteGet()
  const guest = !auth.isLoading && !auth.isAuthenticated
  return (
    <>
      <PhoneAppBar>
        <CentreLogo />
        {guest && <BarSignIn />}
      </PhoneAppBar>
      {site.isError && <ErrorView inline />}
      {site.isPending && <PublicHomeSkeleton />}
      {site.isSuccess && (
        <>
          <PublicHomeHero site={site.data} />
          <PublicHomeDetails site={site.data} />
          <CentreTextLinks site={site.data} />
        </>
      )}
    </>
  )
}
