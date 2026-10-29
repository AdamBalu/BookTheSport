import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { useSiteGet } from 'src/api/endpoints/site/site'
import { AlertIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { SiteDetailsEditor } from './SiteDetailsEditor'
import { SiteDetailsSkeleton } from './SiteDetailsSkeleton'

// screen-admin-centre-details: everything a guest sees on the centre's public page.
export const SiteDetailsView = () => {
  const { t } = useTranslation()
  const site = useSiteGet()
  if (site.isPending) return <SiteDetailsSkeleton />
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
