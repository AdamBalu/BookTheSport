import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Card, IconButton, Typography } from '@mui/material'

import { BOOK_ROUTE, PROFILE_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ErrorView } from 'src/components/ErrorView'
import { CashIcon, ChevronLeftIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { Narrow } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PageStack } from 'src/components/PageStack'
import { OnCardButton } from 'src/components/PaperButton'
import { importedAfterPayments } from 'src/components/payment/importedAfterPayments'
import { ImportedDocumentRow } from 'src/components/payment/ImportedDocumentRow'
import { MyDocumentLink } from 'src/components/payment/MyDocumentLink'
import { PaymentRow } from 'src/components/payment/PaymentRow'
import { PhoneAppBar } from 'src/components/PhoneAppBar'

import { MyInvoiceDialog } from './MyInvoiceDialog'
import { useMyImportedDocumentPages, useMyPaymentPages } from './myPayments.queries'
import { MyPaymentsSkeleton } from './MyPaymentsSkeleton'
import { DesktopTitle } from './MyPaymentsView.styles'

// screen-account-payments (G-P6), a row in Profil: money that came in or is on its way, with documents, then the
// documents the old system issued.
export const MyPaymentsView = () => {
  const { t } = useTranslation()
  const pages = useMyPaymentPages()
  const importedPages = useMyImportedDocumentPages()
  const more = importedAfterPayments(pages, importedPages)
  const { reservations } = useCentreModules()
  const [invoicing, setInvoicing] = useState<{ id: string; open: boolean } | null>(null)
  const payments = [
    ...new Map((pages.data?.pages.flatMap((page) => page.data) ?? []).map((payment) => [payment.id, payment])).values(),
  ]
  const invoiced = payments.find(({ id }) => id === invoicing?.id)
  const back = (
    <IconButton component={Link} to={PROFILE_ROUTE} aria-label={t('account.payments.back')}>
      <ChevronLeftIcon />
    </IconButton>
  )

  const list = () => {
    if (pages.isError || importedPages.isError) return <ErrorView inline title={t('account.payments.loadError')} />
    if (!pages.data || !importedPages.data) return null
    if (payments.length === 0 && more.documents.length === 0)
      return (
        <Card>
          <EmptyBlock>
            <CashIcon />
            <Typography component="p">{t('account.payments.empty')}</Typography>
            {reservations && (
              <OnCardButton size="small" component={Link} to={BOOK_ROUTE}>
                {t('myBookings.book')}
              </OnCardButton>
            )}
          </EmptyBlock>
        </Card>
      )
    return (
      <>
        <ListSurface>
          {payments.map((payment) => (
            <PaymentRow
              key={payment.id}
              payment={payment}
              documentLink={(document) => <MyDocumentLink document={document} />}
              onInvoice={(id) => {
                setInvoicing({ id, open: true })
              }}
            />
          ))}
          {more.documents.map((document) => (
            <ImportedDocumentRow
              key={document.id}
              document={document}
              documentLink={(own) => <MyDocumentLink document={own} />}
            />
          ))}
        </ListSurface>
        {more.hasNextPage && (
          <Button
            variant="text"
            loading={more.isFetchingNextPage}
            onClick={() => {
              void more.fetchNextPage()
            }}
          >
            {t('myBookings.loadMore')}
          </Button>
        )}
      </>
    )
  }

  return (
    <PageStack>
      <PhoneAppBar>
        {back}
        <Typography variant="h1" component="p">
          {t('account.payments.title')}
        </Typography>
      </PhoneAppBar>
      <Narrow>
        <DesktopTitle>
          {back}
          <Typography variant="h1">{t('account.payments.title')}</Typography>
        </DesktopTitle>
        <LoadSwap loading={pages.isPending || importedPages.isPending} skeleton={<MyPaymentsSkeleton />}>
          {list()}
        </LoadSwap>
      </Narrow>
      {invoicing && invoiced && (
        <MyInvoiceDialog
          key={invoicing.id}
          payment={invoiced}
          open={invoicing.open}
          onClose={() => {
            setInvoicing({ ...invoicing, open: false })
          }}
        />
      )}
    </PageStack>
  )
}
