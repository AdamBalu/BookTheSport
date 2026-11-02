import { ADMIN_PRODUCTS_ROUTE } from 'src/app/routes'

import type { CentreModulesDto } from 'src/api/model'

const PRODUCT_TABS = ['passes', 'memberships', 'vouchers', 'codes'] as const
export type ProductTab = (typeof PRODUCT_TABS)[number]

export const isProductTab = (tab: string | undefined): tab is ProductTab => PRODUCT_TABS.some((known) => known === tab)

export const productTabPath = (tab: ProductTab) => ADMIN_PRODUCTS_ROUTE.replace(':tab', tab)

// The tabs this centre has, in the drawn order: passes own the first two, vouchers the other two.
export const productTabsOf = ({ passes, vouchers }: Pick<CentreModulesDto, 'passes' | 'vouchers'>) =>
  PRODUCT_TABS.filter((tab) => (tab === 'passes' || tab === 'memberships' ? passes : vouchers))
