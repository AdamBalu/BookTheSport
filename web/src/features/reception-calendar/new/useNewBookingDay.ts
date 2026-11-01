import { useAddOnsGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { useCalendarGetActivities, useCalendarGetDay } from 'src/api/endpoints/reception-calendar/reception-calendar'

// What the dialog builds its choices from: the activity (desk lengths, courts), the day (staff-bookable time, the
// bookings, the slot grid; cached by the calendar beneath) and the add-ons on offer at the desk.
export const useNewBookingDay = (activityId: string, date: string) => {
  const activities = useCalendarGetActivities()
  const day = useCalendarGetDay({ activityId, date })
  const addOns = useAddOnsGetAll(activityId, undefined, { query: { select: (page) => page.data } })
  return {
    activity: activities.data?.find((entry) => entry.id === activityId),
    day: day.data,
    addOns: addOns.data ?? [],
    failed: activities.isError || day.isError,
    retrying: activities.isFetching || day.isFetching,
    retry: () => {
      void activities.refetch()
      void day.refetch()
    },
  }
}
