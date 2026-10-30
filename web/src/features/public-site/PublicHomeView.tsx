import { useAuth } from 'react-oidc-context'

import { usePublicOpeningHoursGet } from 'src/api/endpoints/opening-hours/opening-hours'
import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { CentreLogo } from 'src/components/CentreLogo'
import { ErrorView } from 'src/components/ErrorView'
import { PhoneAppBar } from 'src/components/PhoneAppBar'

import { ActivityCards } from './ActivityCards'
import { CentreTextLinks } from './CentreTextLinks'
import { PublicHomeDetails } from './PublicHomeDetails'
import { PublicHomeHero } from './PublicHomeHero'
import { PublicHomeSkeleton } from './PublicHomeSkeleton'
import { BarSignIn } from './PublicHomeView.styles'

// screen-public-home with only the data a centre has (design §1): the activity cards above the hours (customer booking).
export const PublicHomeView = () => {
  const auth = useAuth()
  const site = usePublicSiteGet()
  const hours = usePublicOpeningHoursGet()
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
          <ActivityCards />
          <PublicHomeDetails site={site.data} hours={hours.data} hoursPending={hours.isPending} />
          <CentreTextLinks site={site.data} />
        </>
      )}
    </>
  )
}
