import { createRequire } from 'node:module'

import { server } from '../mocks/server'

/** What this file needs of node's internal, untyped `_http_common`: the HTTP parser class and node's parser pool. */
interface HttpParser {
  free: (this: HttpParser) => void
  close: (this: HttpParser) => void
}
interface HttpCommon {
  HTTPParser: { prototype: HttpParser }
  parsers: { list: HttpParser[] }
}

const { HTTPParser, parsers } = createRequire(__filename)('node:_http_common') as HttpCommon
const nodeFree = HTTPParser.prototype.free

/**
 * MSW intercepts every request, supertest's included, and parses each one with two `HTTPParser`s of its own. When done
 * it calls `parser.free()` but never `parser.close()`, so the native parser keeps its JS object alive for good, and that
 * object's `_headers` array, created by MSW inside this spec file's vm context, pins the whole context (AppModule, the
 * Prisma client, PGlite): about 55 MB per spec file, until `npm run test:e2e` ran out of heap. Node frees a parser only
 * after returning it to its pool (`parsers`); a freed parser outside the pool is MSW's, so it is closed here, once its
 * stack has unwound (as node closes the parsers its pool has no room for). Installed per spec file and removed after it,
 * so the patch itself never outlives the context it was defined in.
 */
function freeAndCloseOrphan(this: HttpParser): void {
  nodeFree.call(this)
  if (!parsers.list.includes(this)) {
    setImmediate(() => {
      this.close()
    })
  }
}

// Unhandled outbound requests fail the test: every external call must have a handler in test/mocks/.
beforeAll(() => {
  HTTPParser.prototype.free = freeAndCloseOrphan
  server.listen({ onUnhandledRequest: 'error' })
})

afterEach(() => {
  server.resetHandlers()
})

afterAll(() => {
  server.close()
  HTTPParser.prototype.free = nodeFree
})
