import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMyHoldingsGetMine } from 'src/api/endpoints/holdings/holdings'
import { useMyProductOrdersGetDeskShop, useMyProductOrdersGetShop } from 'src/api/endpoints/payments/payments'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PageStack } from 'src/components/PageStack'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { WalletHeader } from 'src/components/wallet-tabs/WalletHeader'

import { BuyList } from './BuyList'
import { EndedTail } from './EndedTail'
import { MembershipCard, PassCard } from './HoldingCards'
import { PassesSkeleton } from './PassesSkeleton'
import { Column, Columns, Group, RenewButton } from './PassesView.styles'
import { VoucherRow } from './VoucherRow'

import type { HoldingsDto, ShopProductDto } from 'src/api/model'

const NOTHING: readonly ShopProductDto[] = []

type PassesContentProps = { holdings: HoldingsDto; shop: readonly ShopProductDto[]; atDesk: readonly ShopProductDto[] }

const PassesContent = ({ holdings, shop, atDesk }: PassesContentProps) => {
  const { t } = useTranslation()
  const passes = holdings.passes.filter(({ state }) => state === 'usable')
  const memberships = holdings.memberships.filter(({ state }) => state === 'active' || state === 'upcoming')
  const vouchers = holdings.vouchers.filter(({ state }) => state === 'usable' || state === 'preparing')
  const held = passes.length + memberships.length + vouchers.length
  return (
    <Columns>
      <Column>
        {held === 0 && (
          <Typography component="p" color="textSecondary">
            {t('passes.empty')}
          </Typography>
        )}
        {passes.length + memberships.length > 0 && (
          <Group>
            {passes
              .filter(({ fromMembership }) => !fromMembership)
              .map((pass) => (
                <PassCard key={pass.id} pass={pass} />
              ))}
            {memberships.map((membership) => (
              <MembershipCard key={membership.id} membership={membership} shop={shop} />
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
          passes={holdings.passes.filter(({ state }) => state !== 'usable')}
          memberships={holdings.memberships.filter(({ state }) => state === 'ended' || state === 'void')}
          vouchers={holdings.vouchers.filter(({ state }) => state !== 'usable' && state !== 'preparing')}
        />
      </Column>
      <BuyList products={shop} atDesk={atDesk} />
    </Columns>
  )
}

// screen-account-passes (G-V5): what the customer holds, what has ended, and "Koupit". Every figure is the server's.
export const PassesView = () => {
  const { t } = useTranslation()
  const holdings = useMyHoldingsGetMine({ query: { refetchOnMount: 'always' } })
  const shop = useMyProductOrdersGetShop({ query: { refetchOnMount: 'always' } })
  const desk = useMyProductOrdersGetDeskShop()
  const pending = holdings.isPending || shop.isPending || desk.isPending
  const { showLoader } = useLoaderVisibility(pending)
  const content = () => {
    if (holdings.isError || shop.isError)
      return (
        <Group>
          <Typography component="p" color="textSecondary">
            {t('passes.loadError')}
          </Typography>
          <RenewButton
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
    if (holdings.data && shop.data && !pending && !showLoader)
      return <PassesContent holdings={holdings.data} shop={shop.data} atDesk={desk.data ?? NOTHING} />
    return showLoader ? <PassesSkeleton /> : null
  }
  return (
    <PageStack>
      <WalletHeader title={t('passes.title')} />
      {content()}
    </PageStack>
  )
}
