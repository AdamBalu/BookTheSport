import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common'
import { Request } from 'express'

import { AppConfigService } from '../../config/app-config.service'

/**
 * Trial design §2.1: the trial routes are served on `PLATFORM_HOST` only, as platform routes are; anywhere else they
 * answer what a route that does not exist answers. Host names compare case-insensitively.
 */
@Injectable()
export class TrialHostGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(context: ExecutionContext): true {
    const req = context.switchToHttp().getRequest<Request>()
    // Express 5 answers undefined for a request without a Host header.
    const host = (req.hostname as string | undefined)?.toLowerCase()
    if (host !== this.config.platformHost.toLowerCase())
      throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`)
    return true
  }
}
