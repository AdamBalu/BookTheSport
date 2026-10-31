import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { createKioskToken } from '../../auth/authorization/kiosk-token'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ConfigScope } from '../../tenancy/config-scope'
import { shortStaffName, STAFF_NAME_SELECT } from '../staff-name'
import { KioskDto, PairedKioskDto } from './kiosk.dto'
import { KioskMapper } from './kiosk.mapper'

/** Check-in design §2.7: the most live kiosks a centre may hold. */
const KIOSKS_MAX = 10
const KIOSK_LIMIT_MESSAGE = `A centre can have at most ${String(KIOSKS_MAX)} paired tablets.`

/** A kiosk with what names the staff member who paired it. */
const WITH_CREATOR = { createdByStaff: { select: { id: true, ...STAFF_NAME_SELECT } } }

/** Check-in design §5.5: pairing and revoking entrance tablets, in the request transaction. */
@Injectable()
export class KiosksService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly actors: ActorContextStore,
    private readonly audit: AuditService,
    private readonly mapper: KioskMapper,
  ) {}

  /** The live kiosks, newest first (the rules screen). */
  async getLive(): Promise<KioskDto[]> {
    const rows = await this.txHost.tx.checkInKiosk.findMany({
      where: { revokedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: WITH_CREATOR,
    })
    const staffNames = new Map(rows.map((row) => [row.createdByStaff.id, shortStaffName(row.createdByStaff)]))
    return rows.map((row) => this.mapper.toDto(row, { staffNames }))
  }

  /** Under the configuration lock, so the count is exact and a settings save cannot turn self check-in off in between. */
  async create(): Promise<PairedKioskDto> {
    await this.scope.lock()
    const centreId = this.scope.centreId()
    const settings = await this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId },
      select: { selfCheckInEnabled: true },
    })
    // The `centre_settings_self_check_in` CHECK: self check-in on implies a mode other than `off`.
    if (!settings.selfCheckInEnabled) {
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SELF_CHECK_IN_OFF, 'Self check-in is turned off.')
    }
    const live = await this.txHost.tx.checkInKiosk.count({ where: { revokedAt: null } })
    if (live >= KIOSKS_MAX) {
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.KIOSK_LIMIT_REACHED, KIOSK_LIMIT_MESSAGE)
    }
    const { staff } = this.actors.get()
    if (!staff) throw new Error('Pairing a kiosk needs a staff actor (Access.staff).')
    const { token, hash } = createKioskToken()
    const row = await this.txHost.tx.checkInKiosk.create({
      data: { centreId, tokenHash: hash, createdByStaffId: staff.staffMemberId, updatedBy: staff.userAccountId },
      include: WITH_CREATOR,
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CheckInKiosk',
      entityId: row.id,
      oldValues: null,
      newValues: { createdByStaffId: staff.staffMemberId },
    })
    const staffNames = new Map([[staff.staffMemberId, shortStaffName(row.createdByStaff)]])
    return { kiosk: this.mapper.toDto(row, { staffNames }), token }
  }

  /** Idempotent: an already revoked kiosk stays as it was (204); one that never existed at this centre is a 404. */
  async revoke(kioskId: string): Promise<void> {
    const revokedAt = new Date()
    const { count } = await this.txHost.tx.checkInKiosk.updateMany({
      where: { id: kioskId, revokedAt: null },
      data: { revokedAt, updatedBy: this.scope.updatedBy() },
    })
    if (count === 0) {
      await this.txHost.tx.checkInKiosk.findUniqueOrThrow({ where: { id: kioskId }, select: { id: true } })
      return
    }
    await this.audit.record(this.txHost.tx, {
      entityType: 'CheckInKiosk',
      entityId: kioskId,
      oldValues: { revokedAt: null },
      newValues: { revokedAt },
    })
  }
}
