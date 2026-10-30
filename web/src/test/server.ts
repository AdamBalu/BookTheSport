import { setupServer } from 'msw/node'

import { getHealthMock } from 'src/api/endpoints/health/health.msw'
import { getMeMock } from 'src/api/endpoints/me/me.msw'
import { getOpeningHoursMock } from 'src/api/endpoints/opening-hours/opening-hours.msw'
import { getPlatformMock } from 'src/api/endpoints/platform/platform.msw'
import { getSiteMock } from 'src/api/endpoints/site/site.msw'

// Scenario handlers first: MSW answers with the first matching handler, so the generated ones are the fallback.
export const server = setupServer(
  ...getHealthMock(),
  ...getMeMock(),
  ...getOpeningHoursMock(),
  ...getPlatformMock(),
  ...getSiteMock(),
)
