import { useTranslation } from 'react-i18next'

import { PRIVACY_ROUTE, RULES_ROUTE, TERMS_ROUTE } from 'src/app/routes'
import { ChevronRightIcon } from 'src/components/icons/icons'

import { TextLink, TextLinks } from './PublicHomeView.styles'

import type { PublicSiteDto } from 'src/api/model'

// Links to the texts the centre has published; an unpublished one is not offered (design §1: only existing data).
export const CentreTextLinks = ({ site }: { site: PublicSiteDto }) => {
  const { t } = useTranslation()
  const links = [
    { to: TERMS_ROUTE, label: t('centreText.title.terms'), present: site.terms !== null },
    { to: RULES_ROUTE, label: t('centreText.title.rules'), present: site.rulesText !== null },
    { to: PRIVACY_ROUTE, label: t('centreText.title.privacy'), present: site.privacyText !== null },
  ].filter((link) => link.present)
  if (links.length === 0) return null
  return (
    <TextLinks as="nav" aria-label={t('publicHome.texts')}>
      {links.map((link) => (
        <TextLink key={link.to} to={link.to}>
          <span>{link.label}</span>
          <ChevronRightIcon />
        </TextLink>
      ))}
    </TextLinks>
  )
}
