import { HttpStatus } from '@nestjs/common'

import { RefundTarget } from '../../generated/prisma'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { CentreModuleEnum, CentreModuleSet } from './centre-modules'

/** The one refusal, from a route's tag and from a service gate alike. */
export const moduleOff = (): AppException =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.MODULE_OFF, 'This is not available at this centre.')

/** Centre modules design §7.1: for what a route's tag can't see. Outside `centre-modules.ts`, which stays pure (§15). */
export const requireModule = (set: CentreModuleSet, module: CentreModuleEnum): void => {
  if (!set[module]) throw moduleOff()
}

/** Where a person chose to send a refund (§7.3). A policy's target is no choice: `BookingRulesService` keeps it out. */
export const requireRefundTarget = (set: CentreModuleSet, target: RefundTarget): void => {
  if (target === RefundTarget.credit) requireModule(set, CentreModuleEnum.CREDIT)
}
