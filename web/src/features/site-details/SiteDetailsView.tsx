import { useTranslation } from 'react-i18next'

import { type SiteGetQueryResult, useSiteGet } from 'src/api/endpoints/site/site'
import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateView } from 'src/components/StateView'

import { SiteDetailsEditor } from './SiteDetailsEditor'
import { SiteDetailsSkeleton } from './SiteDetailsSkeleton'

import type { UseQueryResult } from '@tanstack/react-query'

// screen-admin-centre-details: everything a guest sees on the centre's public page.
const SiteDetailsContent = ({ site }: { site: UseQueryResult<SiteGetQueryResult, unknown> }) => {
  const { t } = useTranslation()
  if (site.isPending) return null
  if (site.isError)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('siteDetails.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            loading={site.isFetching}
            onClick={() => {
              void site.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )
  return <SiteDetailsEditor site={site.data} />
}

export const SiteDetailsView = () => {
  const site = useSiteGet()
  return (
    <LoadSwap loading={site.isPending} skeleton={<SiteDetailsSkeleton />}>
      <SiteDetailsContent site={site} />
    </LoadSwap>
  )
}
