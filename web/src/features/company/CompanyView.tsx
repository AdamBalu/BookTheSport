import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCompanyGet, useCompanyGetNumberSeries } from 'src/api/endpoints/centre-company/centre-company'
import { usePaymentGatewayGet } from 'src/api/endpoints/payment-gateway/payment-gateway'
import { Button } from 'src/components/Button'
import { ColumnsGrid } from 'src/components/ColumnsGrid'
import { AlertIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { Notice } from 'src/components/Notice'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { StateView } from 'src/components/StateView'

import { missingCompanyFields } from './company.format'
import { CompanyDetailsCard } from './CompanyDetailsCard'
import { CompanySkeleton } from './CompanySkeleton'
import { CardColumn } from './CompanyView.styles'
import { GatewayCard } from './GatewayCard'
import { GatewayMethodsCard } from './GatewayMethodsCard'
import { GatewaySetupCard } from './GatewaySetupCard'
import { NumberSeriesCard } from './NumberSeriesCard'
import { useCompanyWrites } from './useCompanyWrites'
import { VatCard } from './VatCard'

// screen-admin-company-payments (G-P7): what the documents print, each field saving by itself, and the payment gateway.
export const CompanyView = () => {
  const { t, i18n } = useTranslation()
  const company = useCompanyGet()
  const series = useCompanyGetNumberSeries()
  const gateway = usePaymentGatewayGet()
  const writes = useCompanyWrites()
  const failed = company.isError || series.isError || gateway.isError
  const missing = company.data ? missingCompanyFields(company.data) : []

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('company.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('company.caption')}
          </Typography>
        </TitleBlock>
      </PageHeader>
      {failed ? (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('company.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={company.isFetching || series.isFetching || gateway.isFetching}
              onClick={() => {
                void company.refetch()
                void series.refetch()
                void gateway.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      ) : (
        <LoadSwap loading={company.isPending || series.isPending || gateway.isPending} skeleton={<CompanySkeleton />}>
          {company.data && series.data && gateway.data && (
            <>
              {!company.data.complete && (
                <Notice tone="caution" role="status">
                  <AlertIcon />
                  <span>
                    {missing.length > 0
                      ? t(missing.length === 1 ? 'company.incompleteOne' : 'company.incomplete', {
                          fields: new Intl.ListFormat(i18n.language).format(
                            missing.map((field) => t(`company.missing.${field}`)),
                          ),
                        })
                      : t('errors.COMPANY_INCOMPLETE')}
                  </span>
                </Notice>
              )}
              <ColumnsGrid>
                <CardColumn>
                  <CompanyDetailsCard company={company.data} writes={writes} />
                  <VatCard company={company.data} writes={writes} />
                  <NumberSeriesCard series={series.data} writes={writes} />
                </CardColumn>
                <CardColumn>
                  <GatewayCard gateway={gateway.data} companyComplete={company.data.complete} />
                  <GatewaySetupCard gateway={gateway.data} />
                  <GatewayMethodsCard connected={gateway.data.account !== null} />
                </CardColumn>
              </ColumnsGrid>
            </>
          )}
        </LoadSwap>
      )}
    </PageStack>
  )
}
