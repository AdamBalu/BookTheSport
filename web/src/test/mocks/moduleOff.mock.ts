import { http } from 'msw'

import { failure } from './respond'

// Routes a switched-off module's screen must not ask: each answers MODULE_OFF, as the api does, and says it was asked.
export const refusedRoutes = (...paths: readonly string[]) => {
  const asked: string[] = []
  const handlers = paths.map((path) =>
    http.get(`http://localhost/api${path}`, ({ request }) => {
      asked.push(new URL(request.url).pathname)
      return failure(404, 'MODULE_OFF')
    }),
  )
  return { asked, handlers }
}
