import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, Link, Navigate, useNavigate, useParams } from 'react-router'
import { Card, Typography } from '@mui/material'

import { type CustomerCardGetQueryResult, useCustomerCardGet } from 'src/api/endpoints/customer-desk/customer-desk'
import { CUSTOMER_ROUTE, CUSTOMERS_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, UserIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { SectionColumn } from 'src/components/SectionColumn'
import { StateView } from 'src/components/StateView'
import { useItemDialog } from 'src/components/useItemDialog'
import { apiErrorCode, apiErrorDetails, apiErrorStatus } from 'src/utils/apiError'

import { MergeDialog, type MergePair } from '../merge/MergeDialog'
import { AnonymiseCustomerDialog } from './AnonymiseCustomerDialog'
import { AnonymisedCard } from './AnonymisedCard'
import { BlockDialog } from './BlockDialog'
import { BlockedNotice } from './BlockedNotice'
import { CardHeader } from './CardHeader'
import { CardSale } from './CardSale'
import { CardSkeleton } from './CardSkeleton'
import { CreditRow } from './CreditRow'
import { CardLinkButton, Columns } from './CustomerCardView.styles'
import { DebtCard } from './DebtCard'
import { DuplicateNotice } from './DuplicateNotice'
import { EditContactDialog } from './EditContactDialog'
import { GroupsList } from './GroupsList'
import { HoldingsSection } from './HoldingsSection'
import { LimitCard } from './LimitCard'
import { NotesList } from './NotesList'
import { PaymentsSection } from './PaymentsSection'
import { TopUpRuleCard } from './TopUpRuleCard'
import { TrustedPayLater } from './TrustedPayLater'
import { UpcomingBookings } from './UpcomingBookings'
import { type MergedState, useMergedToast } from './useMergedToast'

import type { UseQueryResult } from '@tanstack/react-query'
import type { ProfileSideDto } from 'src/api/model'

const NOT_FOUND = 404

const CustomerCard = ({ query }: { query: UseQueryResult<CustomerCardGetQueryResult, unknown> }) => {
  const { t } = useTranslation()
  const [dialog, setDialog] = useState<'contact' | 'sell' | 'block' | 'anonymise' | null>(null)
  const merge = useItemDialog<MergePair>()
  const navigate = useNavigate()
  const { reservations, credit, passes, vouchers } = useCentreModules()
  const sells = passes || vouchers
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
            <UserIcon />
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
            loading={query.isFetching}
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
  if (!query.isSuccess) return null
  const card = query.data
  if (card.anonymisedAt !== null) return <AnonymisedCard card={card} anonymisedAt={card.anonymisedAt} />
  const mergeWith = (duplicate: ProfileSideDto | undefined) => {
    if (duplicate) merge.show([card, duplicate])
  }
  return (
    <>
      <CardHeader
        card={card}
        onEditContact={() => {
          setDialog('contact')
        }}
        onSell={() => {
          setDialog('sell')
        }}
        onBlock={() => {
          setDialog('block')
        }}
        onMerge={() => {
          mergeWith(card.duplicates[0])
        }}
        onAnonymise={() => {
          setDialog('anonymise')
        }}
      />
      <BlockedNotice card={card} />
      <Columns>
        <SectionColumn>
          <DebtCard debt={card.debt} bookable={reservations} />
          {reservations && <UpcomingBookings card={card} />}
          {sells && <HoldingsSection card={card} />}
          <PaymentsSection card={card} />
          <DuplicateNotice duplicates={card.duplicates} onMerge={card.viewer.support ? undefined : mergeWith} />
        </SectionColumn>
        <SectionColumn>
          {credit && <CreditRow card={card} />}
          <GroupsList card={card} />
          {reservations && (
            <>
              <LimitCard card={card} />
              <TopUpRuleCard card={card} />
              <TrustedPayLater trusted={card.trustedPayLater} />
            </>
          )}
          <NotesList card={card} />
        </SectionColumn>
      </Columns>
      {!card.viewer.support && (
        <>
          {sells && <CardSale card={card} open={dialog === 'sell'} onClose={close} />}
          <EditContactDialog card={card} open={dialog === 'contact'} onClose={close} />
          <BlockDialog card={card} open={dialog === 'block'} onClose={close} />
          <AnonymiseCustomerDialog card={card} open={dialog === 'anonymise'} onClose={close} />
          <MergeDialog
            open={merge.open}
            pair={merge.item}
            onClose={merge.close}
            onMerged={(survivorId) => {
              if (survivorId !== card.id) void navigate(generatePath(CUSTOMER_ROUTE, { customerId: survivorId }))
            }}
          />
        </>
      )}
    </>
  )
}

const CustomerCardSwap = ({ customerId }: { customerId: string }) => {
  // Opening the card is the personal-data view (CUS-5): never prefetched, not re-read on focus (§2.10).
  const query = useCustomerCardGet(customerId, { query: { refetchOnWindowFocus: false } })
  return (
    <LoadSwap loading={query.isPending} skeleton={<CardSkeleton />}>
      <CustomerCard query={query} />
    </LoadSwap>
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
      <CustomerCardSwap key={customerId} customerId={customerId} />
    </PageStack>
  )
}
