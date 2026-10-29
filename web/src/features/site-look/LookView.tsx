import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { useSiteGet } from 'src/api/endpoints/site/site'
import { AlertIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { LookEditor } from './LookEditor'
import { LookViewSkeleton } from './LookViewSkeleton'

import type { SiteLookDto } from 'src/api/model'

// A published look remounts the editor, so its draft starts from what is now live.
const lookKey = (look: SiteLookDto) => [look.accent, look.secondary, look.fontPair, look.logo?.url].join('|')

// screen-admin-look: logo, colours and font pair with a live preview; customers see them after publishing.
export const LookView = () => {
  const { t } = useTranslation()
  const site = useSiteGet()
  if (site.isPending) return <LookViewSkeleton />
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
