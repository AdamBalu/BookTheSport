import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useSupportRequestsGetMine } from 'src/api/endpoints/platform/platform'
import { Button } from 'src/components/Button'
import { AlertIcon, ShieldIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { StateView } from 'src/components/StateView'

import { CentresTableSkeleton } from './CentresTableSkeleton'
import { SupportRequestsTable } from './SupportRequestsTable'

const SKELETON_COLUMNS = 4

// G-S2 "Moje žádosti" (XC-20): the platform admin's requests for read-only access to a centre's customers, last 30
// days, newest first.
export const MySupportRequestsView = () => {
  const { t } = useTranslation()
  const requests = useSupportRequestsGetMine()

  const body = () => {
    if (requests.isPending) return null
    if (requests.isError)
      return (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('platform.supportRequests.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button loading={requests.isFetching} onClick={() => void requests.refetch()}>
              {t('common.action.reload')}
            </Button>
          }
        />
      )
    if (requests.data.length === 0)
      return (
        <StateView
          inline
          tone="accent"
          icon={<ShieldIcon />}
          title={t('platform.supportRequests.empty.title')}
          message={t('platform.supportRequests.empty.body')}
        />
      )
    return <SupportRequestsTable requests={requests.data} />
  }

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('platform.supportRequests.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('platform.supportRequests.subtitle')}
          </Typography>
        </TitleBlock>
      </PageHeader>
      <LoadSwap loading={requests.isPending} skeleton={<CentresTableSkeleton columns={SKELETON_COLUMNS} />}>
        {body()}
      </LoadSwap>
    </PageStack>
  )
}
