import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

import { LogoMarkImage, LogoMarkInitials } from './CentreLogoMark.styles'

// Mockup .cu-logo-lg: the centre's uploaded logo, or its initials on its accent; the name is the heading beside it.
export const CentreLogoMark = () => {
  const centre = useCentre()
  const logo = centre.look?.logo ?? null
  return logo ? (
    <LogoMarkImage src={logo.url} width={logo.width} height={logo.height} alt="" />
  ) : (
    <LogoMarkInitials aria-hidden>{initials(centre.name)}</LogoMarkInitials>
  )
}
