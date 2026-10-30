import { applyDecorators, Body, Controller, HttpCode, Post } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { DESK_QUOTES_PATH, PRICING_PATH, QUOTES_PATH, QUOTES_TAG } from '../config'
import { PricingQuoteService } from './pricing-quote.service'
import { DeskQuoteRequestDto, QUOTE_LINE_DTOS, QuoteDto, QuoteRequestDto } from './quotes.dto'

/** Both routes answer the same: a quote, or 400 / 404 / 409 (unpriced, archived) / 503 (suspended centre). */
const QuoteResponses = () =>
  applyDecorators(
    ApiOkResponse({ type: QuoteDto }),
    ApiBadRequestResponse({ type: ErrorDto }),
    ApiNotFoundResponse({ type: ErrorDto }),
    ApiConflictResponse({ type: ErrorDto }),
    ApiServiceUnavailableResponse({ type: ErrorDto }),
    HttpCode(200),
  )

/**
 * Design §4: what a booking costs (PRC-4–PRC-8, XC-8). Any signed-in caller quotes for their own profile; reception
 * quotes for any profile or a walk-in. No public route: guests get the default price through customer-booking.
 */
@Access.signedIn()
@ApiTags(QUOTES_TAG)
@ApiExtraModels(...QUOTE_LINE_DTOS)
@Controller(PRICING_PATH)
export class QuotesController {
  constructor(private readonly quoteService: PricingQuoteService) {}

  @Post(QUOTES_PATH)
  @QuoteResponses()
  quote(@Body() body: QuoteRequestDto): Promise<QuoteDto> {
    return this.quoteService.quoteOnline(body)
  }

  @Access.staff(StaffRoleEnum.RECEPTION)
  @Post(DESK_QUOTES_PATH)
  @QuoteResponses()
  deskQuote(@Body() body: DeskQuoteRequestDto): Promise<QuoteDto> {
    return this.quoteService.quoteAtDesk(body)
  }
}
