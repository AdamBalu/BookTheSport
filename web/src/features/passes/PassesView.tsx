import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { Typography } from '@mui/material'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useMyHoldingsGetMine } from 'src/api/endpoints/holdings/holdings'
import { useMyProductOrdersGetDeskShop, useMyProductOrdersGetShop } from 'src/api/endpoints/payments/payments'
import { WALLET_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { TicketIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageStack } from 'src/components/PageStack'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'
import { WalletHeader } from 'src/components/wallet-tabs/WalletHeader'

import { BuyList } from './BuyList'
import { DebtNote } from './DebtNote'
import { EndedTail } from './EndedTail'
import { EntryCodeCard } from './EntryCodeCard'
import { MembershipCard, PassCard } from './HoldingCards'
import { PassesSkeleton } from './PassesSkeleton'
import { Column, Columns, Group, RenewButton } from './PassesView.styles'
import { VoucherRow } from './VoucherRow'

import type { HoldingsDto, ShopProductDto } from 'src/api/model'

const NOTHING: readonly ShopProductDto[] = []

type PassesContentProps = {
  holdings: HoldingsDto
  shop: readonly ShopProductDto[]
  atDesk: readonly ShopProductDto[]
  debtMinor: number
}

const PassesContent = ({ holdings, shop, atDesk, debtMinor }: PassesContentProps) => {
  const { t } = useTranslation()
  const passes = holdings.passes.filter(({ state }) => state === 'usable' || state === 'upcoming')
  const memberships = holdings.memberships.filter(({ state }) => state === 'active' || state === 'upcoming')
  const vouchers = holdings.vouchers.filter(({ state }) => state === 'usable' || state === 'preparing')
  const held = passes.length + memberships.length + vouchers.length
  const owes = debtMinor > 0
  return (
    <Columns>
      <Column>
        <EntryCodeCard />
        {owes && shop.length > 0 && <DebtNote debtMinor={debtMinor} />}
        {held === 0 && (
          <EmptyBlock>
            <TicketIcon />
            <Typography variant="subtitle1" component="p">
              {t('passes.empty')}
            </Typography>
          </EmptyBlock>
        )}
        {passes.length + memberships.length > 0 && (
          <Group>
            {passes
              .filter(({ fromMembership }) => !fromMembership)
              .map((pass) => (
                <PassCard key={pass.id} pass={pass} />
              ))}
            {memberships.map((membership) => (
              <MembershipCard key={membership.id} membership={membership} shop={owes ? NOTHING : shop} />
            ))}
            {passes
              .filter(({ fromMembership }) => fromMembership)
              .map((pass) => (
                <PassCard key={pass.id} pass={pass} />
              ))}
          </Group>
        )}
        {vouchers.length > 0 && (
          <Group>
            <Typography variant="groupLabel" component="h2">
              {t('passes.voucher.title')}
            </Typography>
            <ListSurface>
              {vouchers.map((voucher) => (
                <VoucherRow key={voucher.id} voucher={voucher} />
              ))}
            </ListSurface>
          </Group>
        )}
        <EndedTail
          passes={holdings.passes.filter(({ state }) => state !== 'usable' && state !== 'upcoming')}
          memberships={holdings.memberships.filter(({ state }) => state === 'ended' || state === 'void')}
          vouchers={holdings.vouchers.filter(({ state }) => state !== 'usable' && state !== 'preparing')}
        />
      </Column>
      <BuyList products={shop} atDesk={atDesk} locked={owes} />
    </Columns>
  )
}

// screen-account-passes (G-V5): what the customer holds, what has ended, and "Koupit". Every figure is the server's. A
// debtor reads the note and the products, and nothing opens a purchase that would be refused. A centre with none of this
// and a customer who never held any: the page isn't there, and the address goes to the wallet; with Kredit off there is
// no wallet to go to, and "Permanentky" is the customer's tab, so the page stays and says it is empty.
export const PassesView = () => {
  const { t } = useTranslation()
  const holdings = useMyHoldingsGetMine({ query: { refetchOnMount: 'always' } })
  const shop = useMyProductOrdersGetShop({ query: { refetchOnMount: 'always' } })
  const desk = useMyProductOrdersGetDeskShop()
  const wallet = useWalletGetWallet({ query: { refetchOnMount: 'always' } })
  const pending = holdings.isPending || shop.isPending || desk.isPending || wallet.isPending
  const tab = usePassesTab()
  const { credit } = useCentreModules()
  if (credit && tab.known && !tab.shown && !tab.failed) return <Navigate to={WALLET_ROUTE} replace />
  const content = () => {
    if (holdings.isError || shop.isError)
      return (
        <Group>
          <Typography component="p" color="textSecondary">
            {t(tab.vouchersOnly ? 'passes.vouchersOnly.loadError' : 'passes.loadError')}
          </Typography>
          <RenewButton
            loading={holdings.isFetching || shop.isFetching}
            size="small"
            onClick={() => {
              void holdings.refetch()
              void shop.refetch()
            }}
          >
            {t('passes.retry')}
          </RenewButton>
        </Group>
      )
    return (
      <LoadSwap loading={pending} skeleton={<PassesSkeleton />}>
        {holdings.data && shop.data && (
          <PassesContent
            holdings={holdings.data}
            shop={shop.data}
            atDesk={desk.data ?? NOTHING}
            debtMinor={wallet.data?.debtMinor ?? 0}
          />
        )}
      </LoadSwap>
    )
  }
  return (
    <PageStack>
      <WalletHeader title={t(tab.vouchersOnly ? 'passes.vouchersOnly.title' : 'passes.title')} />
      {content()}
    </PageStack>
  )
}
