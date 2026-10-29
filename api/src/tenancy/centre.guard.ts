import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Request } from 'express'

import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { CentreContextStore } from './centre-context.store'
import { CentreResolver } from './centre-resolver.service'
import { getCentreScope } from './centre-scope.decorator'

/** First global guard: an unknown centre answers 404 before any 401 or 429 (design §b). */
@Injectable()
export class CentreGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: CentreResolver,
    private readonly store: CentreContextStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = getCentreScope(this.reflector, context)
    if (scope === 'none') return true

    const centre = await this.resolver.resolve(context.switchToHttp().getRequest<Request>())
    if (centre) {
      this.store.set(centre)
    } else if (scope === 'required') {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.CENTRE_NOT_FOUND,
        'No centre is served at this address.',
      )
    }
    return true
  }
}
