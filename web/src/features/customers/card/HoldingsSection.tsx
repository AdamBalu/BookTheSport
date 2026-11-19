import { useState } from 'react'
import { Card, Skeleton, Typography } from '@mui/material'

import { useReceptionHoldingsGetOfCustomer } from 'src/api/endpoints/holdings/holdings'
import { mockupTokens } from 'src/app/tokens'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { TicketIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'

import { AdjustPassDialog } from './AdjustPassDialog'
import { Block } from './CustomerCardView.styles'
import { DrawPassDialog } from './DrawPassDialog'
import { HoldingMembershipRow } from './HoldingMembershipRow'
import { HoldingPassRow } from './HoldingPassRow'
import { HoldingVoucherRow } from './HoldingVoucherRow'
import { useCardCopy } from './useCardCopy'
import { useEndedRows } from './useEndedRows'
import { VoidHoldingDialog } from './VoidHoldingDialog'

import type { HoldingDialog } from './holdingDialog'
import type { CustomerCardDto, HoldingsDto } from 'src/api/model'

// G-V9: what the customer holds, from the server's figures. Live ones in the list, ended ones behind "Skončené (N)", the
// vouchers this customer bought in a block of their own that goes when there are none. Platform support sees no money.
const HoldingsContent = ({ card, holdings }: { card: CustomerCardDto; holdings: HoldingsDto }) => {
  const { t } = useCardCopy()
  const endedRows = useEndedRows()
  const [dialog, setDialog] = useState<HoldingDialog | null>(null)
  const title = t('holdings.title')
  const { passes, memberships, vouchers } = holdings
  const livePasses = passes.filter(({ state }) => state === 'usable' || state === 'upcoming')
  const liveMemberships = memberships.filter(({ state }) => state === 'active' || state === 'upcoming')
  const liveVouchers = vouchers.filter(({ state }) => state === 'usable' || state === 'preparing')
  const ended = endedRows(holdings)
  const close = () => {
    setDialog(null)
  }
  const name = `${card.firstName} ${card.lastName}`
  return (
    <>
      <Block aria-label={title}>
        <Typography variant="subtitle1" component="h2">
          {title}
        </Typography>
        {livePasses.length + liveMemberships.length > 0 ? (
          <ListSurface>
            {livePasses.map((pass) => (
              <HoldingPassRow key={pass.id} card={card} pass={pass} onDialog={setDialog} />
            ))}
            {liveMemberships.map((membership) => (
              <HoldingMembershipRow key={membership.id} membership={membership} onDialog={setDialog} />
            ))}
          </ListSurface>
        ) : (
          <Card>
            <EmptyBlock dense>
              <TicketIcon />
              <Typography variant="caption" component="p">
                {t('holdings.none')}
              </Typography>
            </EmptyBlock>
          </Card>
        )}
        <ArchivedTail count={ended.length} label={t('holdings.ended', { count: ended.length })}>
          {ended}
        </ArchivedTail>
      </Block>
      {liveVouchers.length > 0 && (
        <Block aria-label={t('holdings.vouchers')}>
          <Typography variant="subtitle1" component="h2">
            {t('holdings.vouchers')}
          </Typography>
          <ListSurface>
            {liveVouchers.map((voucher) => (
              <HoldingVoucherRow key={voucher.id} voucher={voucher} onDialog={setDialog} />
            ))}
          </ListSurface>
        </Block>
      )}
      <DrawPassDialog
        customerId={card.id}
        customerName={name}
        target={dialog?.kind === 'draw' ? dialog : null}
        onClose={close}
      />
      <AdjustPassDialog
        customerId={card.id}
        customerName={name}
        pass={dialog?.kind === 'adjust' ? dialog.pass : null}
        onClose={close}
      />
      <VoidHoldingDialog
        customerId={card.id}
        customerName={name}
        target={dialog?.kind === 'void' ? dialog.target : null}
        onClose={close}
      />
    </>
  )
}

export const HoldingsSection = ({ card }: { card: CustomerCardDto }) => {
  const { t } = useCardCopy()
  const reading = useReceptionHoldingsGetOfCustomer(card.id, { query: { enabled: !card.viewer.support } })
  if (card.viewer.support || reading.isError) return null
  return (
    <LoadSwap
      loading={reading.isPending}
      skeleton={
        <Block aria-label={t('holdings.title')}>
          <Typography variant="subtitle1" component="h2">
            {t('holdings.title')}
          </Typography>
          <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />
        </Block>
      }
    >
      {reading.data && <HoldingsContent card={card} holdings={reading.data} />}
    </LoadSwap>
  )
}
