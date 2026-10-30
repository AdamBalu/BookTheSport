import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { CentreLogoMark } from 'src/components/CentreLogoMark'

import { Identity, IdentityLogo } from './PublicHomeView.styles'

import type { PublicSiteDto } from 'src/api/model'

// The centre's identity above booking (mockup .ph-id): logo, name and tagline; the centre's text is text only (XC-19).
export const PublicHomeHero = ({ site }: { site: PublicSiteDto }) => {
  const centre = useCentre()
  return (
    <Identity>
      <IdentityLogo>
        <CentreLogoMark />
      </IdentityLogo>
      <div>
        <Typography variant="h1">{centre.name}</Typography>
        {site.tagline && (
          <Typography variant="caption" component="p">
            {site.tagline}
          </Typography>
        )}
      </div>
    </Identity>
  )
}
