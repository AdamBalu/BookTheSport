import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'

import { Section } from './ActivityCards.styles'
import { ActivityTilesSkeleton } from './ActivityTilesSkeleton'
import { PhotoBox, PhotoStrip } from './HeroPhotos.styles'
import { ContactSection, InfoCard, InfoSection, PlaceRow } from './PublicHomeDetails.styles'
import { Description, Identity, IdentityLogo, Page } from './PublicHomeView.styles'
import { PublicOpeningHoursSkeleton } from './PublicOpeningHoursSkeleton'

const { publicHome, space } = mockupTokens
const CONTACT_ROWS = 2

// The page's shape while the details load: identity, the tiles, the photo, the description and the info card.
export const PublicHomeSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Page photos role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Identity>
        <IdentityLogo>
          <Skeleton variant="rounded" width={space.heroLogo} height={space.heroLogo} />
        </IdentityLogo>
        <Skeleton variant="text" width="50%" height={tokens.type.pageTitle.size * 2} />
      </Identity>
      <Section as="div">
        <Skeleton variant="text" width="25%" height={tokens.type.cardTitle.size * 2} />
        <ActivityTilesSkeleton />
      </Section>
      <PhotoBox>
        <PhotoStrip>
          <Skeleton variant="rectangular" width="100%" height="100%" />
        </PhotoStrip>
      </PhotoBox>
      <Description as="div">
        <Skeleton variant="text" />
        <Skeleton variant="text" width="70%" />
      </Description>
      <InfoCard>
        <PublicOpeningHoursSkeleton />
        <InfoSection as="div">
          <PlaceRow>
            <Skeleton variant="rounded" width={publicHome.mapThumb} height={publicHome.mapThumb} />
            <Skeleton variant="text" width="50%" />
          </PlaceRow>
        </InfoSection>
        <ContactSection as="div">
          {Array.from({ length: CONTACT_ROWS }, (_, row) => (
            <InfoSection as="div" key={row}>
              <Skeleton variant="text" />
            </InfoSection>
          ))}
        </ContactSection>
      </InfoCard>
    </Page>
  )
}
