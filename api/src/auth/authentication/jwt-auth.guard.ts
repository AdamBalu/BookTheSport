import { ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthGuard } from '@nestjs/passport'
import { Request } from 'express'

import { getRouteAccess } from '../route-access'

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super()
  }

  override canActivate(context: ExecutionContext) {
    // The same precedence as AccessGuard: a method-level Access.* on a @Public() class still needs a token.
    const kind = getRouteAccess(this.reflector, [context.getHandler(), context.getClass()])?.kind
    if (kind === 'public') return true
    // Access.optionalSignIn(): only a request without the header is a guest; any header present is validated (ADR draft C).
    if (kind === 'optionalSignIn' && context.switchToHttp().getRequest<Request>().headers.authorization === undefined) {
      return true
    }
    return super.canActivate(context)
  }
}
