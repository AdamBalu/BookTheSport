import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { StaffAccess } from './staff-access.reader'
import { StaffRoleEnum } from './staff-role.enum'

/** XC-16 (customer-data-gdpr design §4.1): customer data leaves the centre only with the centre admin or `canExport`. */
export function assertMayExport(staff: StaffAccess): void {
  if (staff.role === StaffRoleEnum.CENTRE_ADMIN || staff.canExport) return
  throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'An export needs the Export permission.')
}

/** PAY-3 (payments design §2.7): money goes back to a customer only with the centre admin or `canRefund`. */
export function assertMayRefund(staff: StaffAccess): void {
  if (staff.role === StaffRoleEnum.CENTRE_ADMIN || staff.canRefund) return
  throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'A refund needs the Refund permission.')
}
