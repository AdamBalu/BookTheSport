import { server } from '../mocks/server'

// Unhandled outbound requests fail the test: every external call must have a handler in test/mocks/.
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
})

afterEach(() => {
  server.resetHandlers()
})

afterAll(() => {
  server.close()
})
