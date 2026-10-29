import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

import { Hero, HeroLogoImage, HeroMark, HeroText, Identity, Photo, PhotoStrip } from './PublicHomeView.styles'

import type { PublicSiteDto } from 'src/api/model'

// The centre's photos, logo, name, tagline and description; everything the centre wrote is text only (XC-19).
export const PublicHomeHero = ({ site }: { site: PublicSiteDto }) => {
  const { t } = useTranslation()
  const centre = useCentre()
  const logo = centre.look?.logo ?? null
  const { photos } = site
  return (
    <Hero>
      {photos.length > 0 && (
        <PhotoStrip
          role="region"
          aria-label={t('publicHome.photos')}
          // More than one photo scrolls sideways; focus lets the keyboard scroll it.
          tabIndex={photos.length > 1 ? 0 : undefined}
        >
          {photos.map((photo, index) => (
            <Photo
              key={photo.url}
              src={photo.url}
              width={photo.width}
              height={photo.height}
              loading={index === 0 ? 'eager' : 'lazy'}
              alt={t('publicHome.photo', { index: index + 1, count: photos.length })}
            />
          ))}
        </PhotoStrip>
      )}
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
