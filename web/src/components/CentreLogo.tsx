import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

import { Logo, LogoImage, Mark } from './CentreLogo.styles'

type CentreLogoProps = { className?: string; withName?: boolean }

// The mockup's .logo: the centre's uploaded logo, or its initials on its accent, then its name (as text, XC-19).
export const CentreLogo = ({ className, withName = true }: CentreLogoProps) => {
  const centre = useCentre()
  const logo = centre.look?.logo ?? null
  return (
    <Logo className={className}>
      {logo ? (
        <LogoImage src={logo.url} width={logo.width} height={logo.height} alt="" />
      ) : (
        <Mark aria-hidden>{initials(centre.name)}</Mark>
      )}
      {withName && centre.name}
    </Logo>
  )
}
