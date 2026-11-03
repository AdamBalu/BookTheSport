import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router'

import { ADMIN_CREDIT_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { GiftIcon, MembershipIcon, TagIcon, TicketIcon, WalletIcon } from 'src/components/icons/icons'
import { Track } from 'src/components/SegmentedControl.styles'

import { type ProductTab, productTabPath, productTabsOf } from './productTab'
import { TabLink, TabsNav } from './ProductTabs.styles'

const ICONS: Record<ProductTab, typeof TicketIcon> = {
  passes: TicketIcon,
  memberships: MembershipIcon,
  vouchers: GiftIcon,
  codes: TagIcon,
}

const showWhole = (element: HTMLAnchorElement | null) => {
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// The drawn tabs of "Produkty" this centre has, one route each; a lone tab draws no bar. On a phone they scroll sideways
// inside the track, and the current tab comes into view.
export const ProductTabs = () => {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const modules = useCentreModules()
  const tabs = [
    ...productTabsOf(modules).map((tab) => ({
      to: productTabPath(tab),
      label: `products.tabs.${tab}`,
      Icon: ICONS[tab],
    })),
    ...(modules.credit ? [{ to: ADMIN_CREDIT_ROUTE, label: 'products.tabs.credit', Icon: WalletIcon }] : []),
  ]
  if (tabs.length < 2) return null
  return (
    <TabsNav aria-label={t('products.title')}>
      <Track onSurface={false}>
        {tabs.map(({ to, label, Icon }) => (
          <TabLink key={to} component={NavLink} to={to} ref={pathname === to ? showWhole : undefined}>
            <Icon />
            {t(label)}
          </TabLink>
        ))}
      </Track>
    </TabsNav>
  )
}
