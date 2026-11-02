import { applyDecorators, Body, Controller, HttpCode, Post, Type as ClassType } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { DESK_QUOTES_PATH, PRICING_PATH, QUOTES_PATH, QUOTES_TAG } from '../config'
import { PricingQuoteService } from './pricing-quote.service'
import {
  DeskQuoteDto,
  DeskQuoteRequestDto,
  pricedOrUnpriced,
  QUOTE_LINE_DTOS,
  QuoteDto,
  QuoteRequestDto,
  UnpricedQuoteDto,
} from './quotes.dto'

/**
 * Both routes answer alike: a quote (the desk's also per court) or that the time has no price, or 400 / 404 / 409
 * (archived) / 503 (suspended centre).
 */
const QuoteResponses = (type: ClassType<QuoteDto>) =>
  applyDecorators(
    pricedOrUnpriced(type),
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
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(PRICING_PATH)
export class QuotesController {
  constructor(private readonly quoteService: PricingQuoteService) {}

  @Post(QUOTES_PATH)
  @QuoteResponses(QuoteDto)
  quote(@Body() body: QuoteRequestDto): Promise<QuoteDto | UnpricedQuoteDto> {
    return this.quoteService.quoteOnline(body)
  }

  @Access.staff(StaffRoleEnum.RECEPTION)
  @Post(DESK_QUOTES_PATH)
  @QuoteResponses(DeskQuoteDto)
  deskQuote(@Body() body: DeskQuoteRequestDto): Promise<DeskQuoteDto | UnpricedQuoteDto> {
    return this.quoteService.quoteAtDesk(body)
  }
}
