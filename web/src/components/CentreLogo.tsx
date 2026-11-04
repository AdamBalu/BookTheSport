import { useState } from 'react'

import { useCentre } from 'src/centre/useCentre'
import { isLongName, isWordmark } from 'src/utils/centreLogo'
import { initials } from 'src/utils/initials'

import { Logo, LogoImage, Mark, Name } from './CentreLogo.styles'

type CentreLogoProps = { className?: string; withName?: boolean }

// The mockup's .logo: the centre's uploaded logo, or its initials on its accent, then its name (as text, XC-19). A
// wordmark already spells the name, so it stands alone and names the centre as its alternative text.
export const CentreLogo = ({ className, withName = true }: CentreLogoProps) => {
  const centre = useCentre()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const stored = centre.look?.logo ?? null
  // A logo that fails to load falls back to the initials.
  const logo = stored && stored.url !== failedUrl ? stored : null
  const named = withName && !(logo && isWordmark(logo))
  return (
    <Logo className={className}>
      {logo ? (
        <LogoImage
          src={logo.url}
          width={logo.width}
          height={logo.height}
          alt={withName && !named ? centre.name : ''}
          onError={() => {
            setFailedUrl(logo.url)
          }}
        />
      ) : (
        <Mark aria-hidden>{initials(centre.name)}</Mark>
      )}
      {named && (
        <Name className="logo-name" title={centre.name} long={isLongName(centre.name)}>
          {centre.name}
        </Name>
      )}
    </Logo>
  )
}
