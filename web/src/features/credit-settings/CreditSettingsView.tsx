import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useCreditSettingsGet } from 'src/api/endpoints/credit-settings/credit-settings'
import { tokens } from 'src/app/tokens'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { ProductTabs } from 'src/components/product-tabs/ProductTabs'
import { StackCard } from 'src/components/StackCard'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { Cards, Fields } from './CreditSettings.styles'
import { ExpiryCard } from './ExpiryCard'
import { TopUpCard } from './TopUpCard'

const CardSkeleton = () => (
  <StackCard aria-hidden>
    <Skeleton variant="text" width="50%" />
    <Fields>
      <Skeleton variant="rounded" height={tokens.space.minTarget} />
      <Skeleton variant="rounded" height={tokens.space.minTarget} />
      <Skeleton variant="rounded" height={tokens.space.minTarget} />
    </Fields>
  </StackCard>
)

// screen-admin-products, the tab "Kredit" (G-KC7): nothing to confirm, each field saves itself.
export const CreditSettingsView = () => {
  const { t } = useTranslation()
  const settings = useCreditSettingsGet({ query: { retry: false } })
  const { showLoader } = useLoaderVisibility(settings.isPending)
  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('products.title')}</Typography>
        </TitleBlock>
      </PageHeader>
      <ProductTabs />
      {settings.isError && !settings.data && <WarnNote>{t('creditSettings.loadFailed')}</WarnNote>}
      {settings.data ? (
        <Cards stackOnPhone>
          <TopUpCard settings={settings.data} />
          <ExpiryCard settings={settings.data} />
        </Cards>
      ) : (
        showLoader && (
          <Cards stackOnPhone aria-busy="true">
            <CardSkeleton />
            <CardSkeleton />
          </Cards>
        )
      )}
    </PageStack>
  )
}
