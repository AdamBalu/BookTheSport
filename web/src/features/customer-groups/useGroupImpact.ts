import { keepPreviousData } from '@tanstack/react-query'

import { useCustomerGroupsImpact } from 'src/api/endpoints/customer-groups/customer-groups'

import type { CustomerGroupsImpactParams, GroupValidityDto } from 'src/api/model'

const impactParams = (rule: GroupValidityDto): CustomerGroupsImpactParams => ({
  kind: rule.kind,
  ...(rule.untilDate !== null && { untilDate: rule.untilDate }),
  ...(rule.untilMmdd !== null && { untilMmdd: rule.untilMmdd }),
  ...(rule.months !== null && { months: rule.months }),
})

// What the changed rule would do to the group's current members; asked only while a change is on screen, and the
// last answer stays while the next one loads.
export const useGroupImpact = (groupId: string, rule: GroupValidityDto | null) =>
  useCustomerGroupsImpact(groupId, rule ? impactParams(rule) : { kind: 'permanent' }, {
    query: { enabled: rule !== null, placeholderData: keepPreviousData },
  })
