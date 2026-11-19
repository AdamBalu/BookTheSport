import { useState } from 'react'
import { Card, Skeleton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getCustomerPaymentsGetAllQueryKey } from 'src/api/endpoints/payments/payments'
import { mockupTokens } from 'src/app/tokens'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { CashIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { DeskInvoiceDialog } from 'src/components/payment/DeskInvoiceDialog'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { importedAfterPayments } from 'src/components/payment/importedAfterPayments'
import { ImportedDocumentRow } from 'src/components/payment/ImportedDocumentRow'
import { PaymentRow } from 'src/components/payment/PaymentRow'
import { distinctPaged } from 'src/utils/paging'

import { Block, SkeletonLines, StartTextButton } from './CustomerCardView.styles'
import { useCustomerImportedDocuments, useCustomerPayments } from './customerPayments.queries'
import { useCardCopy } from './useCardCopy'

import type { CustomerCardDto } from 'src/api/model'

type PaymentsSectionProps = { card: CustomerCardDto; readOnly?: boolean }

// "Platby": this customer's payments, newest first, whatever day they were paid, each with its documents and "Vystavit
// fakturu", then the documents the old system issued. The rows are the customer's own from "Moje platby", on the desk's
// routes. Platform support sees no money (§4).
export const PaymentsSection = ({ card, readOnly = false }: PaymentsSectionProps) => {
  const { t } = useCardCopy()
  const queryClient = useQueryClient()
  const pages = useCustomerPayments(card.id, !card.viewer.support)
  const importedPages = useCustomerImportedDocuments(card.id, !card.viewer.support)
  const more = importedAfterPayments(pages, importedPages)
  const [invoicing, setInvoicing] = useState<{ id: string; open: boolean; opens: number }>({
    id: '',
    open: false,
    opens: 0,
  })
  if (card.viewer.support) return null
  const payments = distinctPaged(pages.data?.pages.map((page) => page.data) ?? [], (payment) => payment.id)
  const invoiced = payments.find(({ id }) => id === invoicing.id)
  const body = () => {
    if (pages.isPending || importedPages.isPending) return null
    const failed = pages.isError || importedPages.isError
    if (failed)
      return (
        <Card>
          <Typography variant="caption" component="p">
            {t('customerCard.payments.loadError')}
          </Typography>
        </Card>
      )
    if (payments.length === 0 && more.documents.length === 0)
      return (
        <Card>
          <EmptyBlock dense>
            <CashIcon />
            <Typography variant="caption" component="p">
              {t('customerCard.payments.none')}
            </Typography>
          </EmptyBlock>
        </Card>
      )
    return (
      <ListSurface>
        {payments.map((payment) => (
          <PaymentRow
            key={payment.id}
            payment={payment}
            documentLink={(document) => <DocumentDownload document={document} />}
            onInvoice={
              readOnly
                ? undefined
                : (id) => {
                    setInvoicing(({ opens }) => ({ id, open: true, opens: opens + 1 }))
                  }
            }
          />
        ))}
        {more.documents.map((document) => (
          <ImportedDocumentRow
            key={document.id}
            document={document}
            documentLink={(desk) => <DocumentDownload document={desk} />}
          />
        ))}
      </ListSurface>
    )
  }
  return (
    <Block aria-label={t('customerCard.payments.title')}>
      <Typography variant="subtitle1" component="h2">
        {t('customerCard.payments.title')}
      </Typography>
      <LoadSwap
        loading={pages.isPending || importedPages.isPending}
        skeleton={
          <SkeletonLines aria-hidden>
            <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
            <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
          </SkeletonLines>
        }
      >
        {body()}
      </LoadSwap>
      {more.hasNextPage && (
        <StartTextButton
          variant="text"
          size="small"
          loading={more.isFetchingNextPage}
          onClick={() => {
            void more.fetchNextPage()
          }}
        >
          {t('common.loadMore')}
        </StartTextButton>
      )}
      {invoiced && (
        <DeskInvoiceDialog
          key={invoicing.opens}
          payment={invoiced}
          open={invoicing.open}
          onClose={() => {
            setInvoicing((current) => ({ ...current, open: false }))
          }}
          onIssued={() => {
            void queryClient.invalidateQueries({ queryKey: getCustomerPaymentsGetAllQueryKey(card.id) })
          }}
        />
      )}
    </Block>
  )
}
