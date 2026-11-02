import { useAuth } from 'react-oidc-context'

import { usePublicOpeningHoursGet } from 'src/api/endpoints/opening-hours/opening-hours'
import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { useCentreModules } from 'src/centre/useCentre'
import { CentreLogo } from 'src/components/CentreLogo'
import { ErrorView } from 'src/components/ErrorView'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PhoneAppBar } from 'src/components/PhoneAppBar'

import { ActivityCards } from './ActivityCards'
import { CentreTextLinks } from './CentreTextLinks'
import { HeroPhotos } from './HeroPhotos'
import { ProductCards } from './ProductCards'
import { PublicHomeDetails } from './PublicHomeDetails'
import { PublicHomeHero } from './PublicHomeHero'
import { PublicHomeSkeleton } from './PublicHomeSkeleton'
import { BarSignIn, Description, Page } from './PublicHomeView.styles'

// screen-public-home H1–H11, booking first: the identity, the sport tiles, the photos, the description, one info
// card and the texts; only the data a centre has (design §1). With Rezervace off, what it sells takes the tiles' place
// (G-CM5).
export const PublicHomeView = () => {
  const auth = useAuth()
  const site = usePublicSiteGet()
  const hours = usePublicOpeningHoursGet()
  const { reservations } = useCentreModules()
  const guest = !auth.isLoading && !auth.isAuthenticated
  return (
    <>
      <PhoneAppBar>
        <CentreLogo />
        {guest && <BarSignIn />}
      </PhoneAppBar>
      {site.isError && <ErrorView inline />}
      <LoadSwap loading={site.isPending} skeleton={<PublicHomeSkeleton />}>
        {site.isSuccess && (
          <Page photos={site.data.photos.length > 0}>
            <PublicHomeHero site={site.data} />
            {reservations ? <ActivityCards /> : <ProductCards />}
            {site.data.photos.length > 0 && <HeroPhotos photos={site.data.photos} />}
            {site.data.description && <Description>{site.data.description}</Description>}
            <PublicHomeDetails site={site.data} hours={hours.data} hoursPending={hours.isPending} />
            <CentreTextLinks site={site.data} />
          </Page>
        )}
      </LoadSwap>
    </>
  )
}
