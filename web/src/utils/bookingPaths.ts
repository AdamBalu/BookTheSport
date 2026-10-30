import { generatePath } from 'react-router'

import { BOOK_ROUTE, CHECKOUT_ROUTE } from 'src/app/routes'

export const checkoutPath = (orderId: string) => generatePath(CHECKOUT_ROUTE, { orderId })

// The picker of an activity (design §9: /book/:activityId?date=), optionally on a day.
export const pickerPath = (activityId: string, date?: string, extra: Record<string, string> = {}) => {
  const query = new URLSearchParams({ ...(date ? { date } : {}), ...extra }).toString()
  return `${BOOK_ROUTE}/${encodeURIComponent(activityId)}${query ? `?${query}` : ''}`
}
