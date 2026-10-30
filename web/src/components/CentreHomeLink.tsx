import { useTranslation } from 'react-i18next'

import { HOME_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'

import { CentreLogo } from './CentreLogo'
import { HomeLink } from './CentreLogo.styles'

export const CentreHomeLink = ({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const centre = useCentre()
  return (
    <HomeLink to={HOME_ROUTE} className={className} aria-label={t('nav.home', { centre: centre.name })}>
      <CentreLogo />
    </HomeLink>
  )
}
