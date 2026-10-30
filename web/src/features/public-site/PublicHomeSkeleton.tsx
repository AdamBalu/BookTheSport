import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'

import { PhotoBox } from './HeroPhotos.styles'
import { Busy, Details, Hero, HeroText, Identity, PlaceCard } from './PublicHomeView.styles'
import { PublicOpeningHoursSkeleton } from './PublicOpeningHoursSkeleton'

const { space } = mockupTokens
const CONTACT_ROWS = 2

// The page's shape while the details load: photo box, logo and name, description, the hours, address and contacts.
export const PublicHomeSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Busy role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Hero as="div">
        <PhotoBox>
          <Skeleton variant="rectangular" width="100%" height="100%" />
        </PhotoBox>
        <HeroText>
          <Identity>
            <Skeleton variant="rounded" width={space.heroLogo} height={space.heroLogo} />
            <Skeleton variant="text" width="50%" height={tokens.type.pageTitle.size * 2} />
          </Identity>
          <Skeleton variant="text" />
          <Skeleton variant="text" width="70%" />
        </HeroText>
      </Hero>
      <Details>
        <PublicOpeningHoursSkeleton />
        <PlaceCard>
          <Skeleton variant="rounded" height={space.mapImageHeight} />
          <Skeleton variant="text" width="40%" />
        </PlaceCard>
        <PlaceCard>
          {Array.from({ length: CONTACT_ROWS }, (_, row) => (
            <Skeleton key={row} variant="text" />
          ))}
        </PlaceCard>
      </Details>
    </Busy>
  )
}
