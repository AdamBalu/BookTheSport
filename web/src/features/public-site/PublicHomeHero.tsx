import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { CentreLogoMark } from 'src/components/CentreLogoMark'

import { HeroPhotos } from './HeroPhotos'
import { Hero, HeroText, Identity } from './PublicHomeView.styles'

import type { PublicSiteDto } from 'src/api/model'

// The centre's photos, logo, name, tagline and description; everything the centre wrote is text only (XC-19).
export const PublicHomeHero = ({ site }: { site: PublicSiteDto }) => {
  const centre = useCentre()
  const { photos } = site
  return (
    <Hero>
      {photos.length > 0 && <HeroPhotos photos={photos} />}
      <HeroText>
        <Identity>
          <CentreLogoMark />
          <div>
            <Typography variant="h1">{centre.name}</Typography>
            {site.tagline && (
              <Typography variant="caption" component="p">
                {site.tagline}
              </Typography>
            )}
          </div>
        </Identity>
        {site.description && <Typography>{site.description}</Typography>}
      </HeroText>
    </Hero>
  )
}
