import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { IconButton, Typography } from '@mui/material'

import { usePublicSiteGet } from 'src/api/endpoints/site/site'
import { HOME_ROUTE } from 'src/app/routes'
import { CentreLogo } from 'src/components/CentreLogo'
import { CentreText } from 'src/components/CentreText'
import { CentreTextSkeleton } from 'src/components/CentreTextSkeleton'
import { ErrorView } from 'src/components/ErrorView'
import { ChevronLeftIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { TermsVersion } from 'src/components/TermsVersion'

import { BackLink, Heading, ReadingColumn } from './CentreTextView.styles'

import type { PublicSiteDto } from 'src/api/model'

type CentreTextKind = 'terms' | 'rules' | 'privacy'

const textOf = (site: PublicSiteDto, kind: CentreTextKind) => {
  if (kind === 'terms') return site.terms?.text ?? null
  return kind === 'rules' ? site.rulesText : site.privacyText
}

// screen-public-text: terms, operating rules or privacy as the centre wrote them; terms with version and date.
export const CentreTextView = ({ text: kind }: { text: CentreTextKind }) => {
  const { t } = useTranslation()
  const site = usePublicSiteGet()
  const terms = kind === 'terms' && site.isSuccess ? site.data.terms : null
  return (
    <>
      <PhoneAppBar>
        <IconButton component={Link} to={HOME_ROUTE} aria-label={t('centreText.back')}>
          <ChevronLeftIcon />
        </IconButton>
        <CentreLogo />
      </PhoneAppBar>
      <ReadingColumn>
        <BackLink variant="text" size="small" component={Link} to={HOME_ROUTE}>
          <ChevronLeftIcon />
          {t('centreText.backToHome')}
        </BackLink>
        <Heading>
          <Typography variant="h1">{t(`centreText.title.${kind}`)}</Typography>
          {terms && <TermsVersion terms={terms} />}
        </Heading>
        {site.isError && <ErrorView inline />}
        <LoadSwap loading={site.isPending} skeleton={<CentreTextSkeleton />}>
          {site.isSuccess && <CentreText text={textOf(site.data, kind)} />}
        </LoadSwap>
      </ReadingColumn>
    </>
  )
}
