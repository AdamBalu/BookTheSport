import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

import { HeroPhotos } from './HeroPhotos'
import { Hero, HeroLogoImage, HeroMark, HeroText, Identity } from './PublicHomeView.styles'

import type { PublicSiteDto } from 'src/api/model'

// The centre's photos, logo, name, tagline and description; everything the centre wrote is text only (XC-19).
export const PublicHomeHero = ({ site }: { site: PublicSiteDto }) => {
  const centre = useCentre()
  const logo = centre.look?.logo ?? null
  const { photos } = site
  return (
    <Hero>
      {photos.length > 0 && <HeroPhotos photos={photos} />}
      <HeroText>
        <Identity>
          {logo ? (
            <HeroLogoImage src={logo.url} width={logo.width} height={logo.height} alt="" />
          ) : (
            <HeroMark aria-hidden>{initials(centre.name)}</HeroMark>
          )}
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
