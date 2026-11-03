import { useTranslation } from 'react-i18next'

import { useBookingRulesGet } from 'src/api/endpoints/booking-rules/booking-rules'
import { useActivitiesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { useCustomerGroupsGetAll } from 'src/api/endpoints/customer-groups/customer-groups'
import { Button } from 'src/components/Button'
import { activityOption } from 'src/components/icons/activityOption'
import { AlertIcon, GroupIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateView } from 'src/components/StateView'

import { BookingRulesForm } from './BookingRulesForm'
import { BookingRulesSkeleton } from './BookingRulesSkeleton'

// One page holds every live sport and group (the api caps them at 50 and 20).
const LIST = { pageSize: 200 }

// screen-admin-booking-rules: the rules with the live sports and groups the pay-later dialogs offer (G27); the
// default group is not offered, pay later for everyone is set per sport.
export const BookingRulesView = () => {
  const { t } = useTranslation()
  const rules = useBookingRulesGet()
  const activities = useActivitiesGetAll(LIST)
  const groups = useCustomerGroupsGetAll(LIST)
  const queries = [rules, activities, groups]

  if (queries.some((query) => query.isError))
    return (
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('bookingRules.loadError')}
        message={t('common.error.retryLater')}
        action={
          <Button
            loading={queries.some((query) => query.isFetching)}
            onClick={() => {
              for (const query of queries) if (query.isError) void query.refetch()
            }}
          >
            {t('common.action.reload')}
          </Button>
        }
      />
    )
  const ready = rules.data && activities.data && groups.data
  const activityOptions = (activities.data?.data ?? [])
    .filter((activity) => activity.archivedAt === null && activity.bookable)
    .map(activityOption)
  const groupOptions = (groups.data?.data ?? [])
    .filter((group) => group.archivedAt === null && !group.isDefault)
    .map((group) => ({ value: group.id, label: group.name, icon: <GroupIcon /> }))
  return (
    <LoadSwap loading={!ready} skeleton={<BookingRulesSkeleton />}>
      {rules.data && (
        <BookingRulesForm rules={rules.data} activityOptions={activityOptions} groupOptions={groupOptions} />
      )}
    </LoadSwap>
  )
}
