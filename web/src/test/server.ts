import { setupServer } from 'msw/node'

import { getHealthMock } from 'src/api/endpoints/health/health.msw'
import { getMeMock } from 'src/api/endpoints/me/me.msw'
import {
  getOpeningHoursMock,
  getPublicOpeningHoursGetMockHandler,
} from 'src/api/endpoints/opening-hours/opening-hours.msw'
import { getPlatformMock } from 'src/api/endpoints/platform/platform.msw'
import { getSiteMock } from 'src/api/endpoints/site/site.msw'

import { noActivities } from './mocks/booking.mock'
import { rulesWithCheckInOn } from './mocks/bookingRules.mock'
import { noArrivals } from './mocks/checkIn.mock'
import { noUnresolved } from './mocks/checkInCards.mock'
import { noImportedVouchers } from './mocks/holdings.mock'
import { importedDocumentsHandlers, walletHandler } from './mocks/payments.mock'
import { noOpeningHours } from './mocks/publicOpeningHours.mock'

// Scenario handlers first: MSW answers with the first matching handler, so the generated ones are the fallback.
export const server = setupServer(
  ...getHealthMock(),
  ...getMeMock(),
  getPublicOpeningHoursGetMockHandler(noOpeningHours),
  noActivities,
  rulesWithCheckInOn,
  noArrivals,
  noUnresolved,
  noImportedVouchers,
  walletHandler(false),
  ...importedDocumentsHandlers(),
  ...getOpeningHoursMock(),
  ...getPlatformMock(),
  ...getSiteMock(),
)
