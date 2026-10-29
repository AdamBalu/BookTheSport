import { demoCreate, getDemoGetAllQueryKey } from 'src/api/endpoints/demo-items/demo-items'
import { DemoCreateBody } from 'src/api/zod/demo-items/demo-items.zod'
import { registerOutboxHandler } from 'src/offline/outbox'

// agent-stack:sample-feature (deletable) — demonstrates an offline-capable mutation routed through the outbox.
export const DEMO_CREATE = 'demo.create'

registerOutboxHandler(DEMO_CREATE, {
  run: (payload) => demoCreate(DemoCreateBody.parse(payload)),
  invalidates: [getDemoGetAllQueryKey()],
})
