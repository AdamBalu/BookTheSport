import { createParamDecorator, ExecutionContext } from '@nestjs/common'

import { AuthenticatedUser } from './jwt.types'

export const User = createParamDecorator((data: keyof AuthenticatedUser | undefined, ctx: ExecutionContext) => {
  const { user } = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>()
  return data ? user?.[data] : user
})
// usage: @User() user: AuthenticatedUser   |   @User('email') email: string
