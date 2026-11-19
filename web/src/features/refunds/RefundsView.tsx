import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useMe } from 'src/auth/useMe'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ForbiddenView } from 'src/components/ForbiddenView'
import { CheckIcon, RefundIcon } from 'src/components/icons/icons'
import { ListPager } from 'src/components/ListPager'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageStack } from 'src/components/PageStack'
import { CreateRefundDialog, type RefundRequest } from 'src/components/payment/CreateRefundDialog'
import { mayRefund } from 'src/components/payment/mayRefund'

import { type RefundRowActions, RefundRows } from './RefundRows'
import { useRefundRows } from './refunds.queries'
import { Block } from './Refunds.styles'
import { ResolveRefundDialog, type ResolveRequest } from './ResolveRefundDialog'

import type { ReactNode } from 'react'

const BlockSkeleton = () => (
  <ListSurface aria-busy="true">
    {['a', 'b', 'c'].map((row) => (
      <ListRow key={row} aria-hidden>
        <Skeleton variant="text" width="70%" />
      </ListRow>
    ))}
  </ListSurface>
)

type SectionProps = RefundRowActions & {
  query: ReturnType<typeof useRefundRows>
  title: string
  caption?: string
  empty: { line: string; icon: ReactNode } | null
}

const RefundSection = ({ query, title, caption, empty, ...actions }: SectionProps) => {
  const { t } = useTranslation()
  const rows = query.data?.pages.flatMap((page) => page.data) ?? []
  const body = () => {
    if (query.isError && !query.data) return <WarnNote>{t('refunds.loadFailed')}</WarnNote>
    if (!query.data) return null
    if (rows.length === 0)
      return empty === null ? null : (
        <EmptyBlock>
          {empty.icon}
          <Typography variant="subtitle1" component="p">
            {empty.line}
          </Typography>
        </EmptyBlock>
      )
    return (
      <>
        <RefundRows label={title} rows={rows} {...actions} />
        <ListPager
          shown={rows.length}
          total={query.data.pages[0]?.total ?? 0}
          hasMore={query.hasNextPage}
          loading={query.isFetchingNextPage}
          onMore={() => {
            void query.fetchNextPage()
          }}
        />
      </>
    )
  }
  const hasRows = rows.length > 0
  return (
    <Block>
      <Typography variant="h2" component="h2">
        {title}
      </Typography>
      {caption && hasRows && (
        <Typography variant="caption" component="p">
          {caption}
        </Typography>
      )}
      <LoadSwap loading={query.isPending} skeleton={<BlockSkeleton />}>
        {body()}
      </LoadSwap>
    </Block>
  )
}

// screen-reception-refunds (PAY-3, XC-11, G-P4): what needs a person first. For the centre admin and the Refund
// permission; the api checks it too.
export const RefundsView = () => {
  const { t } = useTranslation()
  const staff = useMe().data?.staff
  const check = useRefundRows('check')
  const other = useRefundRows('other')
  const [resolving, setResolving] = useState<ResolveRequest | null>(null)
  const [reissuing, setReissuing] = useState<RefundRequest | null>(null)
  if (!mayRefund(staff)) return <ForbiddenView />
  const actions: RefundRowActions = {
    onResolve: (row, outcome) => {
      setResolving({ row, outcome })
    },
    onReissue: ({ paymentId, amountMinor }) => {
      if (paymentId !== null) setReissuing({ paymentId, amountMinor })
    },
  }
  const noneToCheck = check.data?.pages[0]?.total === 0 ? { line: t('refunds.check.empty'), icon: <CheckIcon /> } : null
  const noneAtAll = noneToCheck !== null ? { line: t('refunds.other.empty'), icon: <RefundIcon /> } : null
  return (
    <PageStack>
      <Typography variant="h1">{t('refunds.title')}</Typography>
      <RefundSection
        query={check}
        title={t('refunds.check.title')}
        caption={t('refunds.check.caption')}
        empty={noneToCheck}
        {...actions}
      />
      <RefundSection query={other} title={t('refunds.other.title')} empty={noneAtAll} {...actions} onReissue={null} />
      <ResolveRefundDialog
        request={resolving}
        onClose={() => {
          setResolving(null)
        }}
      />
      <CreateRefundDialog
        request={reissuing}
        onClose={() => {
          setReissuing(null)
        }}
      />
    </PageStack>
  )
}
