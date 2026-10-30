import { useCustomerGroupsImpact } from 'src/api/endpoints/customer-groups/customer-groups'

import type { CustomerGroupsImpactParams, GroupValidityDto, GroupValidityImpactDto } from 'src/api/model'

const impactParams = (rule: GroupValidityDto): CustomerGroupsImpactParams => ({
  kind: rule.kind,
  ...(rule.untilDate !== null && { untilDate: rule.untilDate }),
  ...(rule.untilMmdd !== null && { untilMmdd: rule.untilMmdd }),
  ...(rule.months !== null && { months: rule.months }),
})

// Whether "Přepočítat i stávajícím" can be chosen: not before the rule's own answer is in, nor for a document's
// expiry (G9), nor when the recompute would overlap a membership (the api answers 409 GROUP_MEMBERSHIP_OVERLAP).
type ImpactStatus = 'loading' | 'failed' | 'document' | 'conflict' | 'ready'

export type GroupImpact = { status: ImpactStatus; impact: GroupValidityImpactDto | undefined; error: unknown }

const statusOf = (rule: GroupValidityDto, impact: GroupValidityImpactDto): ImpactStatus => {
  if (rule.kind === 'document' || !impact.recomputable) return 'document'
  return impact.conflictCount > 0 ? 'conflict' : 'ready'
}

// What the changed rule would do to the group's current members; asked only while a change is on screen. Only the
// answer for this group and this rule counts, so another one never shows while it loads.
export const useGroupImpact = (groupId: string, rule: GroupValidityDto | null): GroupImpact => {
  const query = useCustomerGroupsImpact(groupId, rule ? impactParams(rule) : { kind: 'permanent' }, {
    query: { enabled: rule !== null },
  })
  if (query.isError) return { status: 'failed', impact: undefined, error: query.error }
  if (!rule || !query.data)
    return { status: rule?.kind === 'document' ? 'document' : 'loading', impact: undefined, error: null }
  return { status: statusOf(rule, query.data), impact: query.data, error: null }
}
