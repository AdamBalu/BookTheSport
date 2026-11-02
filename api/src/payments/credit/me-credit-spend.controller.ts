import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { CREDIT_TAG, DEBTS_CREDIT_SPEND_PATH, ME_PATH, ORDER_CREDIT_SPEND_PATH } from '../config'
import { MyPaymentDto } from '../payments.dto'
import { CreditSpendReqDto } from './credit.dto'
import { MeCreditSpendService } from './me-credit-spend.service'

/** An unpaid booking or a debt paid from the customer's own credit (credit design §2.4, §2.6). */
@Access.signedIn()
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.CREDIT)
@Controller(ME_PATH)
export class MeCreditSpendController {
  constructor(private readonly spends: MeCreditSpendService) {}

  @Post(ORDER_CREDIT_SPEND_PATH)
  @ApiCreatedResponse({ type: MyPaymentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  spendOnOrder(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: CreditSpendReqDto,
  ): Promise<MyPaymentDto> {
    return this.spends.spendOnOrder(orderId, body)
  }

  @Post(DEBTS_CREDIT_SPEND_PATH)
  @ApiCreatedResponse({ type: [MyPaymentDto] })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  spendOnDebts(@Body() body: CreditSpendReqDto): Promise<MyPaymentDto[]> {
    return this.spends.spendOnDebts(body)
  }
}
