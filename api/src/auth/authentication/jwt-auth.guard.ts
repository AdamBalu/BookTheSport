import { ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthGuard } from '@nestjs/passport'

import { getRouteAccess } from '../route-access'

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super()
  }

  override canActivate(context: ExecutionContext) {
    // The same precedence as AccessGuard: a method-level Access.* on a @Public() class still needs a token.
    if (getRouteAccess(this.reflector, [context.getHandler(), context.getClass()])?.kind === 'public') return true
    return super.canActivate(context)
  }
}
