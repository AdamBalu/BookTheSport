import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useBenefitProvidersGetAll } from 'src/api/endpoints/benefit-providers/benefit-providers'
import { Button } from 'src/components/Button'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { AlertIcon, PlusIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { PaperButton } from 'src/components/PaperButton'
import { StateView } from 'src/components/StateView'

import { AddProviderDialog } from './AddProviderDialog'
import { BenefitCardsSkeleton } from './BenefitCardsSkeleton'
import { ProviderCard } from './ProviderCard'
import { BenefitReport } from './report/BenefitReport'

// screen-admin-benefit-cards (BEN-1, BEN-5, G-B1, G-B2): the providers the centre accepts, each field saving by itself,
// and the monthly report under them.
export const BenefitCardsView = () => {
  const { t } = useTranslation()
  const list = useBenefitProvidersGetAll()
  const [adding, setAdding] = useState(false)

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('benefitCards.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('benefitCards.caption')}
          </Typography>
        </TitleBlock>
        <PaperButton
          size="small"
          startIcon={<PlusIcon />}
          onClick={() => {
            setAdding(true)
          }}
        >
          {t('benefitCards.add.title')}
        </PaperButton>
      </PageHeader>
      {list.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('benefitCards.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={list.isFetching}
              onClick={() => {
                void list.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      <LoadSwap loading={list.isPending} skeleton={<BenefitCardsSkeleton />}>
        {list.isSuccess && (
          <>
            <ColumnsGrid>
              {list.data.providers.map((provider) => (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  activities={list.data.activities}
                  checkInOff={list.data.checkInOff}
                />
              ))}
            </ColumnsGrid>
            <BenefitReport providers={list.data.providers} />
          </>
        )}
      </LoadSwap>
      <AddProviderDialog
        open={adding}
        onClose={() => {
          setAdding(false)
        }}
      />
    </PageStack>
  )
}
