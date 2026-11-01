import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCreditSettingsGet } from 'src/api/endpoints/credit-settings/credit-settings'
import { mockupTokens } from 'src/app/tokens'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { CardBone } from 'src/components/CardBone'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { ProductTabs } from 'src/components/product-tabs/ProductTabs'

import { Cards } from './CreditSettings.styles'
import { ExpiryCard } from './ExpiryCard'
import { TopUpCard } from './TopUpCard'

// screen-admin-products, the tab "Kredit" (G-KC7): nothing to confirm, each field saves itself.
export const CreditSettingsView = () => {
  const { t } = useTranslation()
  const settings = useCreditSettingsGet({ query: { retry: false } })
  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('products.title')}</Typography>
        </TitleBlock>
      </PageHeader>
      <ProductTabs />
      {settings.isError && !settings.data && <WarnNote>{t('creditSettings.loadFailed')}</WarnNote>}
      <LoadSwap
        loading={settings.isPending}
        skeleton={
          <Cards stackOnPhone aria-busy="true">
            {mockupTokens.cardBones.credit.map((size, card) => (
              <CardBone key={card} size={size} />
            ))}
          </Cards>
        }
      >
        {settings.data && (
          <Cards stackOnPhone>
            <TopUpCard settings={settings.data} />
            <ExpiryCard settings={settings.data} />
          </Cards>
        )}
      </LoadSwap>
    </PageStack>
  )
}
