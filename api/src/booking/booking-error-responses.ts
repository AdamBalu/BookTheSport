import { applyDecorators } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'

import { ErrorDto } from '../common/dto/error.dto'

/**
 * Every signed-in booking route can answer 400, 401, 404 (an unknown or another customer's id), 409 and 503 (a
 * suspended centre): the holds, my bookings and the watches document them alike.
 */
export const BookingErrorResponses = () =>
  applyDecorators(
    ApiBadRequestResponse({ type: ErrorDto }),
    ApiUnauthorizedResponse({ type: ErrorDto }),
    ApiNotFoundResponse({ type: ErrorDto }),
    ApiConflictResponse({ type: ErrorDto }),
    ApiServiceUnavailableResponse({ type: ErrorDto }),
  )
