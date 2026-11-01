import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router'

import { ADMIN_CREDIT_ROUTE } from 'src/app/routes'
import { GiftIcon, TagIcon, TicketIcon, UsersIcon, WalletIcon } from 'src/components/icons/icons'
import { Track } from 'src/components/SegmentedControl.styles'

import { productTabPath } from './productTab'
import { TabLink, TabsScroller } from './ProductTabs.styles'

const TABS: readonly { to: string; label: string; Icon: typeof TicketIcon }[] = [
  { to: productTabPath('passes'), label: 'products.tabs.passes', Icon: TicketIcon },
  { to: productTabPath('memberships'), label: 'products.tabs.memberships', Icon: UsersIcon },
  { to: productTabPath('vouchers'), label: 'products.tabs.vouchers', Icon: GiftIcon },
  { to: productTabPath('codes'), label: 'products.tabs.codes', Icon: TagIcon },
  { to: ADMIN_CREDIT_ROUTE, label: 'products.tabs.credit', Icon: WalletIcon },
]

const showWhole = (element: HTMLAnchorElement | null) => {
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// The drawn tabs of "Produkty", one route each. On a phone the row scrolls sideways, and the current tab comes into view.
export const ProductTabs = () => {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  return (
    <TabsScroller aria-label={t('products.title')}>
      <Track onSurface={false}>
        {TABS.map(({ to, label, Icon }) => (
          <TabLink key={to} component={NavLink} to={to} ref={pathname === to ? showWhole : undefined}>
            <Icon />
            {t(label)}
          </TabLink>
        ))}
      </Track>
    </TabsScroller>
  )
}
