import { generatePath } from 'react-router'
import { useInfiniteQuery } from '@tanstack/react-query'

import { getMyOrdersGetAllQueryKey, myOrdersGetAll } from 'src/api/endpoints/my-bookings/my-bookings'
import { MY_BOOKING_ROUTE, MY_ORDER_ROUTE } from 'src/app/routes'

import type { MyBookingsScope } from 'src/api/model'

const PAGE_SIZE = 20

export const myBookingPath = (bookingId: string) => generatePath(MY_BOOKING_ROUTE, { bookingId })

export const myOrderPath = (orderId: string) => generatePath(MY_ORDER_ROUTE, { orderId })

export const bookingCalendarPath = (bookingId: string) => `/me/bookings/${bookingId}/calendar.ics`

export const orderCalendarPath = (orderId: string) => `/me/orders/${orderId}/calendar.ics`

// "Načíst další" (G20): the scope's pages of 20 orders under the generated list key, so invalidating
// `getMyOrdersGetAllQueryKey()` refreshes every page read.
export const useMyOrderPages = (scope: MyBookingsScope) =>
  useInfiniteQuery({
    queryKey: [...getMyOrdersGetAllQueryKey({ scope, pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) => myOrdersGetAll({ scope, pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
  })
