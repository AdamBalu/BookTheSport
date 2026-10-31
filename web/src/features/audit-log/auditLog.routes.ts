import { generatePath } from 'react-router'

import {
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_RESOURCES_ROUTE,
  ADMIN_STAFF_ROUTE,
  CUSTOMER_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
} from 'src/app/routes'

import type { AuditLogObjectDto } from 'src/api/model'

// Where a row opens (design §10). `other` and a deleted object have nowhere to go; a customer's card logs its own view.
export const auditObjectRoute = ({ type, id, deleted }: AuditLogObjectDto) => {
  if (deleted) return null
  switch (type) {
    case 'customer':
      return generatePath(CUSTOMER_ROUTE, { customerId: id })
    case 'booking':
      return `${RECEPTION_CALENDAR_ROUTE}?${new URLSearchParams({ booking: id }).toString()}`
    case 'price_list':
      return ADMIN_PRICE_LISTS_ROUTE
    case 'activity':
      return ADMIN_RESOURCES_ROUTE
    case 'staff':
      return ADMIN_STAFF_ROUTE
    case 'other':
      return null
  }
}
