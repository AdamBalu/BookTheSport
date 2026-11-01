import { useState } from 'react'

import { useCentre } from 'src/centre/useCentre'
import { initials } from 'src/utils/initials'

import { Logo, LogoImage, Mark, Name } from './CentreLogo.styles'

type CentreLogoProps = { className?: string; withName?: boolean }

// The mockup's .logo: the centre's uploaded logo, or its initials on its accent, then its name (as text, XC-19).
export const CentreLogo = ({ className, withName = true }: CentreLogoProps) => {
  const centre = useCentre()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const stored = centre.look?.logo ?? null
  // A logo that fails to load falls back to the initials.
  const logo = stored && stored.url !== failedUrl ? stored : null
  return (
    <Logo className={className}>
      {logo ? (
        <LogoImage
          src={logo.url}
          width={logo.width}
          height={logo.height}
          alt=""
          onError={() => {
            setFailedUrl(logo.url)
          }}
        />
      ) : (
        <Mark aria-hidden>{initials(centre.name)}</Mark>
      )}
      {withName && (
        <Name className="logo-name" title={centre.name}>
          {centre.name}
        </Name>
      )}
    </Logo>
  )
}
