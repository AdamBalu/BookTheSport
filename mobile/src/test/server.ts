import { setupServer } from 'msw/native'

import { getDemoItemsMock } from 'src/api/endpoints/demo-items/demo-items.msw'
import { getHealthMock } from 'src/api/endpoints/health/health.msw'

import { demoHandlers } from './mocks/demo.mock'

// Scenario handlers first: MSW answers with the first matching handler, so the generated ones are the fallback.
export const server = setupServer(...demoHandlers, ...getDemoItemsMock(), ...getHealthMock())
