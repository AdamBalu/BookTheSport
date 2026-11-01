import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

import { Heading, Section } from './ActivityCards.styles'
import { ActivityTilesSkeleton } from './ActivityTilesSkeleton'
import { PhotoBox, PhotoStrip } from './HeroPhotos.styles'
import { ContactSection, InfoCard, InfoSection, PlaceRow } from './PublicHomeDetails.styles'
import { Description, Identity, IdentityLogo, Page } from './PublicHomeView.styles'
import { PublicOpeningHoursSkeleton } from './PublicOpeningHoursSkeleton'

const { publicHome, space } = mockupTokens
const CONTACT_ROWS = 2

const ThirdLine = styled(Skeleton)(({ theme }) => ({ [theme.breakpoints.up('md')]: { display: 'none' } }))

// The page's shape while the details load: identity, the tiles, the photo, the description and the info card.
export const PublicHomeSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Page photos role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Identity>
        <IdentityLogo>
          <Skeleton variant="rounded" width={space.heroLogo} height={space.heroLogo} />
        </IdentityLogo>
        <div>
          <Typography variant="h1" component="p">
            <Skeleton variant="text" width={publicHome.skeletonIdentity} />
          </Typography>
          <Typography variant="caption" component="p">
            <Skeleton variant="text" width={publicHome.skeletonIdentity} />
          </Typography>
        </div>
      </Identity>
      <Section as="div">
        <Heading as="div">
          <Skeleton variant="text" width="25%" />
        </Heading>
        <ActivityTilesSkeleton />
      </Section>
      <PhotoBox>
        <PhotoStrip>
          <Skeleton variant="rectangular" width="100%" height="100%" />
        </PhotoStrip>
      </PhotoBox>
      <Description as="div">
        <Skeleton variant="text" />
        <Skeleton variant="text" width="90%" />
        <ThirdLine variant="text" width="70%" />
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
