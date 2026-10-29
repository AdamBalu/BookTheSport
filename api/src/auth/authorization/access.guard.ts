import { CanActivate, ExecutionContext, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Request } from 'express'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AuthenticatedUser } from '../authentication/jwt.types'
import { IS_PUBLIC_KEY } from '../authentication/public.decorator'
import { ACCESS_KEY, AccessRequirement } from './access.decorator'
import { ActorContextStore } from './actor-context.store'
import { StaffAccess, StaffAccessReader } from './staff-access.reader'
import { StaffRoleEnum } from './staff-role.enum'

const OTP_METHOD = 'otp'
const PLATFORM_ADMIN_ROLE = 'platform_admin'
const ROLE_RANK: Record<StaffRoleEnum, number> = {
  [StaffRoleEnum.RECEPTION]: 1,
  [StaffRoleEnum.CENTRE_ADMIN]: 2,
}

/**
 * The fourth global guard (ADR-0016 draft), after the centre, the rate limit and the token: deny by default, staff
 * authorised per request from `StaffMember`. A caller who is not active staff at this centre gets the same 404 as a
 * route that does not exist (XC-3); active staff without 2FA get 403 TWO_FACTOR_REQUIRED (XC-15).
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly centres: CentreContextStore,
    private readonly tenantDb: TenantDb,
    private readonly staffReader: StaffAccessReader,
    private readonly actors: ActorContextStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()]
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true
    const requirement = this.reflector.getAllAndOverride<AccessRequirement | undefined>(ACCESS_KEY, targets)
    if (!requirement) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'The route declares no access rule.')
    }

    const req = context.switchToHttp().getRequest<Request & { user: AuthenticatedUser }>()
    const { user } = req
    const twoFactor = user.amr.includes(OTP_METHOD)
    const centre = this.centres.get()
    // Guards run before the tenant transaction opens, so this never nests (TenantDb.run refuses to).
    const staff = centre ? await this.tenantDb.run(centre.id, (tx) => this.staffReader.findActive(tx, user.id)) : null
    this.actors.set({
      subject: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactor,
      platformAdmin: twoFactor && user.roles.includes(PLATFORM_ADMIN_ROLE),
      staff,
    })
    if (requirement.kind === 'staff') this.checkStaff(req, staff, twoFactor, requirement.minRole)
    return true
  }

  private checkStaff(req: Request, staff: StaffAccess | null, twoFactor: boolean, minRole: StaffRoleEnum): void {
    // Word for word what Nest answers for a route that does not exist.
    if (!staff) throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`)
    if (!twoFactor) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCodeEnum.TWO_FACTOR_REQUIRED,
        'Staff routes require a sign-in with two factors.',
      )
    }
    if (ROLE_RANK[staff.role] < ROLE_RANK[minRole]) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'Your role does not allow this.')
    }
  }
}
