import { HttpStatus, Injectable, NestMiddleware } from '@nestjs/common'
import { NextFunction, Request, Response } from 'express'

import { AppConfigService } from '../../config/app-config.service'
import { TRIAL_TOKEN_HEADER } from './config'

const ALLOW_METHODS = 'POST, GET'
const ALLOW_HEADERS = `content-type, ${TRIAL_TOKEN_HEADER}`
/** How long a browser may reuse a preflight's answer, in seconds. */
const PREFLIGHT_MAX_AGE = '600'

/**
 * Trial design §2.1: CORS for the `/trials` routes only, the one place the api answers it besides the centre context.
 * On `PLATFORM_HOST`, an `Origin` in `TRIAL_SIGNUP_ORIGINS` is echoed; nothing else gets an allow header. No
 * credentials (no cookies). A preflight is answered here, allowed or not, and never reaches routing.
 */
@Injectable()
export class TrialCorsMiddleware implements NestMiddleware {
  constructor(private readonly config: AppConfigService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const host = (req.hostname as string | undefined)?.toLowerCase()
    if (host !== this.config.platformHost.toLowerCase()) {
      next()
      return
    }
    const origin = req.headers.origin
    const allowed = origin !== undefined && this.config.trials.signupOrigins.includes(origin.toLowerCase())
    res.vary('Origin')
    if (allowed) res.setHeader('Access-Control-Allow-Origin', origin)
    if (req.method !== 'OPTIONS') {
      next()
      return
    }
    if (allowed) {
      res.setHeader('Access-Control-Allow-Methods', ALLOW_METHODS)
      res.setHeader('Access-Control-Allow-Headers', ALLOW_HEADERS)
      res.setHeader('Access-Control-Max-Age', PREFLIGHT_MAX_AGE)
    }
    res.status(HttpStatus.NO_CONTENT).end()
  }
}
