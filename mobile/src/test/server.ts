import { setupServer } from 'msw/native'

import { getHealthMock } from 'src/api/endpoints/health/health.msw'

// The generated handlers are the baseline; specs add their scenario handlers per case with server.use(...).
export const server = setupServer(...getHealthMock())
