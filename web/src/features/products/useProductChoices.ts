import { useTranslation } from 'react-i18next'

import { useActivitiesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { useCustomerGroupsGetAll } from 'src/api/endpoints/customer-groups/customer-groups'
import { useCentre } from 'src/centre/useCentre'
import { formatVatRate, vatRatesOf } from 'src/utils/vatRates'

import { WHOLE_LIST } from './products.format'

// The groups a membership can grant: only those with the rule "Členstvím"; archived ones stay readable on what names them.
export const useMembershipGroups = (enabled = true) => {
  const groups = useCustomerGroupsGetAll({ ...WHOLE_LIST, includeArchived: true }, { query: { enabled } })
  return (groups.data?.data ?? []).filter((group) => group.joinRule === 'membership')
}

// The centre's live activities: a pass may name a service that is not booked (Sauna), a discount or free hours may not.
export const useProductActivities = () => useActivitiesGetAll(WHOLE_LIST).data?.data ?? []

// The currency's curated rates; nothing is preselected (ADR-0046).
export const useVatOptions = () => {
  const { i18n } = useTranslation()
  const { currency } = useCentre()
  return vatRatesOf(currency).map((rate) => ({ value: String(rate), label: formatVatRate(rate, i18n.language) }))
}
