import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Put, UseInterceptors } from '@nestjs/common'
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import {
  GATEWAY_MODE_PATH,
  GATEWAY_MODE_PREVIEW_PATH,
  GATEWAY_TEST_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_GATEWAY_TAG,
} from '../config'
import {
  PatchPaymentGatewayModeDto,
  PaymentGatewayDto,
  PaymentGatewayModePreviewDto,
  PaymentGatewayTestDto,
  PutPaymentGatewayDto,
} from './payment-gateway.dto'
import { PaymentGatewayService } from './payment-gateway.service'

/** Payments design §4: the gateway block of the centre admin's "Firma a platby". */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(PAYMENT_GATEWAY_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.ONLINE_PAYMENTS)
@Controller(PAYMENT_GATEWAY_PATH)
export class PaymentGatewayController {
  constructor(private readonly paymentGatewayService: PaymentGatewayService) {}

  @Get()
  @ApiOkResponse({ type: PaymentGatewayDto })
  get(): Promise<PaymentGatewayDto> {
    return this.paymentGatewayService.get()
  }

  @ManualTenantTransaction()
  @NoBodyLog()
  @Put()
  @ApiOkResponse({ type: PaymentGatewayDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(200)
  put(@Body() body: PutPaymentGatewayDto): Promise<PaymentGatewayDto> {
    return this.paymentGatewayService.put(body)
  }

  @Delete()
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(): Promise<void> {
    return this.paymentGatewayService.delete()
  }

  @ManualTenantTransaction()
  @Patch(GATEWAY_MODE_PATH)
  @ApiOkResponse({ type: PaymentGatewayDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  patchMode(@Body() body: PatchPaymentGatewayModeDto): Promise<PaymentGatewayDto> {
    return this.paymentGatewayService.patchMode(body)
  }

  @ManualTenantTransaction()
  @Get(GATEWAY_MODE_PREVIEW_PATH)
  @ApiOkResponse({ type: PaymentGatewayModePreviewDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  previewLive(): Promise<PaymentGatewayModePreviewDto> {
    return this.paymentGatewayService.previewLive()
  }

  @ManualTenantTransaction()
  @Post(GATEWAY_TEST_PATH)
  @ApiOkResponse({ type: PaymentGatewayTestDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(200)
  test(): Promise<PaymentGatewayTestDto> {
    return this.paymentGatewayService.test()
  }
}
