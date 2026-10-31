import { CallHandler, ExecutionContext, HttpStatus, Injectable, NestInterceptor } from '@nestjs/common'
import { Request } from 'express'
import { Observable } from 'rxjs'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'

/**
 * A `DELETE` here takes nothing from the caller: the profile comes from the token (design §6, §11.1). A body is refused
 * like any undeclared property; with no `@Body()` DTO the validation pipe never sees one.
 */
@Injectable()
export class NoBodyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { body } = context.switchToHttp().getRequest<Request<unknown, unknown, object | undefined>>()
    if (body && Object.keys(body).length > 0)
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'This route takes no body.')
    return next.handle()
  }
}
