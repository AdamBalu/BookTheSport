import { ADMIN_PRODUCTS_ROUTE } from 'src/app/routes'

const PRODUCT_TABS = ['passes', 'memberships', 'vouchers', 'codes'] as const
export type ProductTab = (typeof PRODUCT_TABS)[number]

export const isProductTab = (tab: string | undefined): tab is ProductTab => PRODUCT_TABS.some((known) => known === tab)

export const productTabPath = (tab: ProductTab) => ADMIN_PRODUCTS_ROUTE.replace(':tab', tab)
