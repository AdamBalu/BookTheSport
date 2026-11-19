import { http, passthrough } from 'msw'
import { setupServer } from 'msw/node'

import { comgateHandlers } from './fake-comgate/comgate.mock'
import { keycloakAdminHandlers } from './keycloak-admin.mock'
import { mapTilesHandlers } from './map-tiles.mock'
import { turnstileHandlers } from './turnstile.mock'

const passThroughHandler = http.all('http://127.0.0.1*/:path*', passthrough)

export const server = setupServer(
  // ...every xxxHandlers array (one test/mocks/<name>.mock.ts per integrated service)
  ...keycloakAdminHandlers,
  ...mapTilesHandlers,
  ...comgateHandlers,
  ...turnstileHandlers,
  passThroughHandler, // ALWAYS last
)
