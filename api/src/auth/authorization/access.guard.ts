import { CanActivate, ExecutionContext, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Request } from 'express'

import { CentreStatus } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { TrialAccessPort } from '../../platform/trials/trial-access.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { getCentreScopeOf } from '../../tenancy/centre-scope.decorator'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AuthenticatedUser } from '../authentication/jwt.types'
import { getRouteAccess } from '../route-access'
import { ActorContextStore } from './actor-context.store'
import { KioskAccessReader } from './kiosk-access.reader'
import { KioskContextStore } from './kiosk-context.store'
import { hashKioskToken } from './kiosk-token'
import { StaffAccess, StaffAccessReader } from './staff-access.reader'
import { StaffRoleEnum } from './staff-role.enum'
import { SupportGrantReader } from './support-grant.reader'

const OTP_METHOD = 'otp'
const PLATFORM_ADMIN_ROLE = 'platform_admin'
const KIOSK_TOKEN_HEADER = 'x-kiosk-token'
const ROLE_RANK: Record<StaffRoleEnum, number> = {
  [StaffRoleEnum.RECEPTION]: 1,
  [StaffRoleEnum.CENTRE_ADMIN]: 2,
}

/** The same answer as `CentreGuard`'s for a suspended centre (ADR-0014: a 5xx body is generic). */
const centreNotOpen = () =>
  new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.CENTRE_SUSPENDED, 'Service unavailable.')

/**
 * The fourth global guard (ADR-0016 draft), after the centre, the rate limit and the token: deny by default, staff
 * authorised per request from `StaffMember`. A caller who is not active staff at this centre gets the same 404 as a
 * route that does not exist (XC-3); active staff without 2FA get 403 TWO_FACTOR_REQUIRED (XC-15), except the admin of a
 * live self-service trial (trial design §3.2). On a route declared `Access.staff(min, { support: true })`, a platform
 * admin with no membership here and an active support grant at this centre passes too (XC-20), after the same 2FA
 * check; without a grant it is the same 404. An `Access.kiosk()` route takes
 * a paired tablet's device token and nothing else (check-in design §2.7). A `prelive` centre answers 503 CENTRE_SUSPENDED
 * to anyone but its own staff and a two-factor platform admin with a live grant (data migration plan P18); only a request
 * with no token on a signed-in route still reaches its 401 first, in `JwtAuthGuard`.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly centres: CentreContextStore,
    private readonly tenantDb: TenantDb,
    private readonly staffReader: StaffAccessReader,
    private readonly supportReader: SupportGrantReader,
    private readonly kioskReader: KioskAccessReader,
    private readonly kiosks: KioskContextStore,
    private readonly actors: ActorContextStore,
    private readonly config: AppConfigService,
    private readonly trials: TrialAccessPort,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()]
    const requirement = getRouteAccess(this.reflector, targets)
    if (!requirement) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'The route declares no access rule.')
    }
    if (requirement.kind === 'public') return true
    if (requirement.kind === 'platformAdmin') return this.checkPlatformAdmin(context)
    if (requirement.kind === 'kiosk') return this.checkKiosk(context)

    const centre = this.centres.get()
    // Fail closed: CentreGuard already answers this for scope `required`; staff routes never run without a centre.
    if (!centre && (requirement.kind === 'staff' || getCentreScopeOf(this.reflector, targets) === 'required')) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.CENTRE_NOT_FOUND,
        'No centre is served at this address.',
      )
    }
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>()
    const { user } = req
    // A guest on an Access.optionalSignIn() route: JwtAuthGuard let a request without a token through, so no actor.
    if (!user) {
      if (requirement.kind === 'optionalSignIn') {
        if (centre?.status === CentreStatus.prelive) throw centreNotOpen()
        return true
      }
      throw new Error('A route that needs a token was reached without an authenticated user.')
    }
    const twoFactor = user.amr.includes(OTP_METHOD)
    const platformAdmin = user.roles.includes(PLATFORM_ADMIN_ROLE)
    // Guards run before the tenant transaction opens, so this never nests (TenantDb.run refuses to).
    const { staff, grant, trial } = centre
      ? await this.tenantDb.run(centre.id, async (tx) => {
          const now = new Date()
          const member = await this.staffReader.findActive(tx, user.id)
          // XC-20: only a platform admin who is not staff here can read under a grant; staff stay on the staff path.
          const active = !member && platformAdmin ? await this.supportReader.findActive(tx, user.id, now) : null
          // Trial design §3.2: asked only of staff without OTP, and answered with no query at a real centre.
          const exempt =
            member !== null &&
            !twoFactor &&
            (await this.trials.isExemptTrialAdmin(tx, centre, user.id, user.roles, now))
          return { staff: member, grant: active, trial: exempt }
        })
      : { staff: null, grant: null, trial: false }
    if (centre?.status === CentreStatus.prelive && !staff && !(twoFactor && grant)) throw centreNotOpen()
    this.actors.set({
      subject: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactor,
      platformAdmin: twoFactor && platformAdmin,
      staff,
      support: twoFactor ? grant : null,
      ...(trial ? { trial: true as const } : {}),
    })
    if (requirement.kind !== 'staff') return true
    if (!staff && requirement.support && grant) {
      this.checkTwoFactor(twoFactor)
      return true
    }
    // A trial admin passes the 2FA check as if signed in with it; `twoFactor` above stays what the token says.
    this.checkStaff(req, staff, twoFactor || trial, requirement.minRole)
    return true
  }

  /** ADR-0030 draft: no centre, no StaffMember read. Wrong host or no role = the unknown-route 404; no 2FA = 403. */
  private checkPlatformAdmin(context: ExecutionContext): true {
    const req = context.switchToHttp().getRequest<Request & { user: AuthenticatedUser }>()
    const { user } = req
    // Host names compare case-insensitively; Express 5 answers undefined for a request without a Host header.
    const host = (req.hostname as string | undefined)?.toLowerCase()
    if (host !== this.config.platformHost.toLowerCase() || !user.roles.includes(PLATFORM_ADMIN_ROLE)) {
      throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`)
    }
    if (!user.amr.includes(OTP_METHOD)) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCodeEnum.TWO_FACTOR_REQUIRED,
        'Platform routes require a sign-in with two factors.',
      )
    }
    this.actors.set({
      subject: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactor: true,
      platformAdmin: true,
      staff: null,
      support: null,
    })
    return true
  }

  /**
   * Check-in design §2.7: the live kiosk of the resolved centre with this token's hash. A missing, unknown, revoked or
   * foreign token is one 401; a lookup of a high-entropy value, so no timing-safe comparison applies.
   */
  private async checkKiosk(context: ExecutionContext): Promise<true> {
    const centre = this.centres.get()
    const token = context.switchToHttp().getRequest<Request>().headers[KIOSK_TOKEN_HEADER]
    const kiosk =
      centre && typeof token === 'string' && token !== ''
        ? await this.tenantDb.run(centre.id, (tx) => this.kioskReader.findLive(tx, hashKioskToken(token)))
        : null
    if (!kiosk) {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCodeEnum.UNAUTHORIZED, 'The kiosk is not paired.')
    }
    this.kiosks.set({ kioskId: kiosk.id })
    return true
  }

  private checkStaff(req: Request, staff: StaffAccess | null, twoFactor: boolean, minRole: StaffRoleEnum): void {
    // Word for word what Nest answers for a route that does not exist.
    if (!staff) throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`)
    this.checkTwoFactor(twoFactor)
    if (ROLE_RANK[staff.role] < ROLE_RANK[minRole]) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'Your role does not allow this.')
    }
  }

  /**
   * XC-15 for staff, ADR-0017 for a support reader: the staff realm role always signs in with two factors. The one
   * exception is the admin of a live self-service trial (trial design §3.2), never a support reader.
   */
  private checkTwoFactor(twoFactor: boolean): void {
    if (!twoFactor) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCodeEnum.TWO_FACTOR_REQUIRED,
        'Staff routes require a sign-in with two factors.',
      )
    }
  }
}
