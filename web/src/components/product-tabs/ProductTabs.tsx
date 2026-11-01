import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router'

import { GiftIcon, TagIcon, TicketIcon, UsersIcon } from 'src/components/icons/icons'
import { Track } from 'src/components/SegmentedControl.styles'

import { type ProductTab, productTabPath } from './productTab'
import { TabLink, TabsScroller } from './ProductTabs.styles'

const TABS: readonly { tab: ProductTab; Icon: typeof TicketIcon }[] = [
  { tab: 'passes', Icon: TicketIcon },
  { tab: 'memberships', Icon: UsersIcon },
  { tab: 'vouchers', Icon: GiftIcon },
  { tab: 'codes', Icon: TagIcon },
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
        {TABS.map(({ tab, Icon }) => (
          <TabLink
            key={tab}
            component={NavLink}
            to={productTabPath(tab)}
            ref={pathname === productTabPath(tab) ? showWhole : undefined}
          >
            <Icon />
            {t(`products.tabs.${tab}`)}
          </TabLink>
        ))}
      </Track>
    </TabsScroller>
  )
}
