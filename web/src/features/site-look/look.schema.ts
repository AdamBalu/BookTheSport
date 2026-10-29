import { SiteLookUpdateBody } from 'src/api/zod/site/site.zod'

import type { z } from 'zod'

// The publish body as generated; every control only produces valid values, readability is the api's check.
export const lookSchema = SiteLookUpdateBody
export type LookValues = z.infer<typeof lookSchema>
