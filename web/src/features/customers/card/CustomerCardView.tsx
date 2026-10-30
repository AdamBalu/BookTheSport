import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, Link, Navigate, useParams } from 'react-router'
import { Button, Card, Typography } from '@mui/material'

import { useCustomerCardGet } from 'src/api/endpoints/customer-desk/customer-desk'
import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon } from 'src/components/icons/icons'
import { PageHeader } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { SectionColumn } from 'src/components/SectionColumn'
import { StateView } from 'src/components/StateView'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { apiErrorCode, apiErrorDetails, apiErrorStatus } from 'src/utils/apiError'

import { BlockDialog } from './BlockDialog'
import { BlockedNotice } from './BlockedNotice'
import { CardHeader } from './CardHeader'
import { CardSkeleton } from './CardSkeleton'
import { CardLinkButton, Columns } from './CustomerCardView.styles'
import { DebtCard } from './DebtCard'
import { DuplicateNotice } from './DuplicateNotice'
import { EditContactDialog } from './EditContactDialog'
import { GroupsList } from './GroupsList'
import { LimitCard } from './LimitCard'
import { NotesList } from './NotesList'
import { TrustedPayLater } from './TrustedPayLater'
import { UpcomingBookings } from './UpcomingBookings'
import { type MergedState, useMergedToast } from './useMergedToast'

const NOT_FOUND = 404

const CustomerCard = ({ customerId }: { customerId: string }) => {
  const { t } = useTranslation()
  // Opening the card is the personal-data view (CUS-5): never prefetched, not re-read on focus (§2.10).
  const query = useCustomerCardGet(customerId, { query: { refetchOnWindowFocus: false } })
  const { showLoader } = useLoaderVisibility(query.isPending)
  const [dialog, setDialog] = useState<'contact' | 'block' | null>(null)
  useMergedToast(query.data)
  const close = () => {
    setDialog(null)
  }

  if (query.isError) {
    const [survivorId] = apiErrorDetails(query.error)
    if (apiErrorCode(query.error) === 'CUSTOMER_MERGED' && survivorId) {
      const state: MergedState = { merged: true }
      return <Navigate to={generatePath(CUSTOMER_ROUTE, { customerId: survivorId })} replace state={state} />
    }
    if (apiErrorStatus(query.error) === NOT_FOUND) {
      return (
        <Card>
          <EmptyBlock>
            <Typography variant="subtitle1">{t('customerCard.notFound')}</Typography>
            <CardLinkButton component={Link} to={CUSTOMERS_ROUTE} size="small">
              {t('customerCard.toList')}
            </CardLinkButton>
          </EmptyBlock>
        </Card>
      )
    }
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('customerCard.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            onClick={() => {
              void query.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )
  }
  if (!query.isSuccess) return showLoader ? <CardSkeleton /> : null
  const card = query.data
  return (
    <>
      <CardHeader
        card={card}
        onEditContact={() => {
          setDialog('contact')
        }}
        onBlock={() => {
          setDialog('block')
        }}
      />
      <BlockedNotice card={card} />
      <Columns>
        <SectionColumn>
          <DebtCard debt={card.debt} />
          <UpcomingBookings card={card} />
          <DuplicateNotice duplicates={card.duplicates} />
        </SectionColumn>
        <SectionColumn>
          <GroupsList card={card} />
          <LimitCard card={card} />
          <TrustedPayLater trusted={card.trustedPayLater} />
          <NotesList card={card} />
        </SectionColumn>
      </Columns>
      {!card.viewer.support && (
        <>
          <EditContactDialog card={card} open={dialog === 'contact'} onClose={close} />
          <BlockDialog card={card} open={dialog === 'block'} onClose={close} />
        </>
      )}
    </>
  )
}

// screen-reception-customer-card: the desk search, then everything reception checks about one customer and acts on
// (CUS-2, CUS-3, CUS-7). A card per customer id, so moving to another customer starts with a fresh one.
export const CustomerCardView = () => {
  const { customerId = '' } = useParams()
  return (
    <PageStack>
      <PageHeader>
        <CustomerSearchField />
      </PageHeader>
      <CustomerCard key={customerId} customerId={customerId} />
    </PageStack>
  )
}
