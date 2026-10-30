import { HttpStatus, Injectable } from '@nestjs/common'

import { instantAt } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { quote } from '../engine/pricing.engine'
import { PricingScope } from '../pricing-scope'
import { PricingConfigLoader } from '../quotes/pricing-config.loader'
import { validatePriceListBody } from './price-list.rules'
import { PricePreviewDto, PricePreviewRequestDto } from './price-preview.dto'
import { PricePreviewMapper } from './price-preview.mapper'

/**
 * PRC-9: prices the editor's unsaved list for one time, court and group (design §4, §5). The body passes the same
 * rules as a save (`validatePriceListBody`); the quote loader checks the activity, the court and the length and
 * supplies the centre's groups and holidays; the pure engine prices the inline list as the only candidate, with the
 * chosen group as the only membership. Reads only, in the request's tenant transaction: no lock, no write.
 */
@Injectable()
export class PricePreviewService {
  constructor(
    private readonly scope: PricingScope,
    private readonly loader: PricingConfigLoader,
    private readonly mapper: PricePreviewMapper,
  ) {}

  async preview(dto: PricePreviewRequestDto): Promise<PricePreviewDto> {
    validatePriceListBody(dto.list, { currency: this.scope.currency() })
    const startsAt = instantAt(dto.date, dto.startMinute, this.scope.timezone())
    const loaded = await this.loader.load({
      activityId: dto.activityId,
      resourceId: dto.resourceId,
      startsAt,
      minutes: dto.minutes,
      addOns: [],
      customerProfileId: null,
      onlineOnly: false,
    })
    // The previewed group and every cell's group are the centre's, archived ones included (else 404, XC-3).
    const groupIds = [dto.groupId, ...dto.list.rows.flatMap((row) => row.cells.map((cell) => cell.groupId))]
    if (!groupIds.every((groupId) => loaded.groupNames.has(groupId)))
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The customer group was not found.')

    const outcome = quote(
      { ...loaded.config, priceLists: [this.mapper.createPricingListFromDto(dto.list)] },
      {
        startsAt,
        minutes: dto.minutes,
        addOns: [],
        customer: { memberships: [{ groupId: dto.groupId, validFrom: dto.date, validUntil: null, revokedAt: null }] },
        bookingKind: 'single',
      },
      new Date(),
    )
    return this.mapper.mapPricePreviewToDto(outcome, { groupNames: loaded.groupNames })
  }
}
