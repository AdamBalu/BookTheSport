import { ExecutionContext, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

const NO_BODY_LOG_KEY = 'noBodyLog'

/** Payments design §5.2: `LOG_BODY_ENABLED` never writes this route's body, which holds a secret or personal data. */
export const NoBodyLog = () => SetMetadata(NO_BODY_LOG_KEY, true)

export const isNoBodyLog = (reflector: Reflector, context: ExecutionContext): boolean =>
  reflector.getAllAndOverride<boolean | undefined>(NO_BODY_LOG_KEY, [context.getHandler(), context.getClass()]) === true
