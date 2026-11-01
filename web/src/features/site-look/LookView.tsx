import { useTranslation } from 'react-i18next'

import { type SiteGetQueryResult, useSiteGet } from 'src/api/endpoints/site/site'
import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateView } from 'src/components/StateView'

import { LookEditor } from './LookEditor'
import { LookViewSkeleton } from './LookViewSkeleton'

import type { UseQueryResult } from '@tanstack/react-query'
import type { SiteLookDto } from 'src/api/model'

// A published look remounts the editor, so its draft starts from what is now live.
const lookKey = (look: SiteLookDto) => [look.accent, look.secondary, look.fontPair, look.logo?.url].join('|')

// screen-admin-look: logo, colours and font pair with a live preview; customers see them after publishing.
const LookContent = ({ site }: { site: UseQueryResult<SiteGetQueryResult, unknown> }) => {
  const { t } = useTranslation()
  if (site.isPending) return null
  if (site.isError)
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('look.loadError')}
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
  return <LookEditor key={lookKey(site.data.look)} look={site.data.look} />
}

export const LookView = () => {
  const site = useSiteGet()
  return (
    <LoadSwap loading={site.isPending} skeleton={<LookViewSkeleton />}>
      <LookContent site={site} />
    </LoadSwap>
  )
}
