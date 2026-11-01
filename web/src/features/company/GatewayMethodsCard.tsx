import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { Button } from 'src/components/Button'
import { AlertIcon, CheckIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { Notice } from 'src/components/Notice'
import { ReadRow } from 'src/components/ReadRow'
import { SectionCard } from 'src/components/SectionCard'
import { apiErrorCode } from 'src/utils/apiError'

import { offeredMethods } from './company.format'
import { useGatewayMethods } from './company.queries'
import { Muted } from './CompanyView.styles'

const LOADING_ROWS = 4

const OfferedIcon = styled(CheckIcon)(({ theme }) => ({ color: theme.vars.palette.success.main }))

// "Nabízené platební metody" (G-P7, D4): read from Comgate's answer, not toggles, because the merchant decides these in
// Comgate's portal.
export const GatewayMethodsCard = ({ connected }: { connected: boolean }) => {
  const { t } = useTranslation()
  const test = useGatewayMethods(connected)
  const title = t('company.methods.title')

  if (!connected) {
    return (
      <SectionCard title={title}>
        <Muted>{t('company.methods.afterConnect')}</Muted>
      </SectionCard>
    )
  }
  const methods = test.data?.ok ? offeredMethods(test.data.methods) : null
  const failure = test.isError
    ? apiErrorCode(test.error) === 'GATEWAY_UNAVAILABLE'
      ? 'errors.GATEWAY_UNAVAILABLE'
      : 'common.error.retryLater'
    : test.data && !test.data.ok
      ? 'errors.GATEWAY_CREDENTIALS_REJECTED'
      : null

  return (
    <SectionCard
      title={title}
      aside={
        <Button
          loading={test.isFetching}
          variant="text"
          size="small"

          onClick={() => {
            void test.refetch()
          }}
        >
          {t('company.methods.verifyAgain')}
        </Button>
      }
    >
      <LoadSwap
        loading={test.isPending}
        skeleton={
          <div role="status" aria-busy="true" aria-label={t('common.loading')}>
            {Array.from({ length: LOADING_ROWS }, (_, row) => (
              <ReadRow key={row}>
                <Skeleton variant="text" width="45%" />
              </ReadRow>
            ))}
          </div>
        }
      >
        {failure && (
          <Notice tone="caution" role="alert">
            <AlertIcon />
            <span>{t(failure)}</span>
          </Notice>
        )}
        {methods && (
          <>
            <div>
              {methods.known.map((group) => (
                <ReadRow key={group}>
                  <span>{t(`company.methods.${group}`)}</span>
                  <OfferedIcon />
                </ReadRow>
              ))}
              {methods.other.map((id) => (
                <ReadRow key={id}>
                  <span>{id}</span>
                  <OfferedIcon />
                </ReadRow>
              ))}
            </div>
            <Typography variant="caption" component="p">
              {t('company.methods.caption')}
            </Typography>
          </>
        )}
      </LoadSwap>
    </SectionCard>
  )
}
