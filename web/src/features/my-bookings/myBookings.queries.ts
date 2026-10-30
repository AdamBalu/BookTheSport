import { generatePath } from 'react-router'
import { useInfiniteQuery } from '@tanstack/react-query'

import { getMyBookingsGetAllQueryKey, myBookingsGetAll } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKING_ROUTE } from 'src/app/routes'

import type { MyBookingsScope } from 'src/api/model'

const PAGE_SIZE = 20

export const myBookingPath = (bookingId: string) => generatePath(MY_BOOKING_ROUTE, { bookingId })

export const bookingCalendarPath = (bookingId: string) => `/me/bookings/${bookingId}/calendar.ics`

// "Načíst další" (G20): the scope's pages of 20 under the generated list key, so invalidating
// `getMyBookingsGetAllQueryKey()` refreshes every page read.
export const useMyBookingPages = (scope: MyBookingsScope) =>
  useInfiniteQuery({
    queryKey: [...getMyBookingsGetAllQueryKey({ scope, pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) => myBookingsGetAll({ scope, pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
  })
