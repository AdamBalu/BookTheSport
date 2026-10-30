import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CustomerNoteDto } from '../card/customer-card.dto'
import { CARD_NOTE_SELECT, CustomerCardMapper } from '../card/customer-card.mapper'
import { deskStaff, deskViewer } from '../desk-actor'
import { CreateCustomerNoteDto } from './customer-notes.dto'
import { CustomerNotesMapper } from './customer-notes.mapper'

/** Live notes per profile (customers design §2.8, architect's call 18). */
export const CUSTOMER_NOTES_MAX = 200

/**
 * Staff notes on the card (customers design §2.8): added by reception and up, never edited, soft-deleted by their
 * author or a centre admin (ADR-0041). Audited by id only, never the text (ADR draft E).
 */
@Injectable()
export class CustomerNotesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly lock: CustomerProfileLock,
    private readonly audit: AuditService,
    private readonly actors: ActorContextStore,
    private readonly cards: CustomerCardMapper,
    private readonly mapper: CustomerNotesMapper,
  ) {}

  @Transactional()
  async create(customerId: string, body: CreateCustomerNoteDto): Promise<CustomerNoteDto> {
    const tx = this.txHost.tx
    const profile = await this.lock.share(tx, customerId)
    if ((await tx.customerNote.count({ where: { customerProfileId: customerId } })) >= CUSTOMER_NOTES_MAX)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_NOTE_LIMIT,
        `A customer can have at most ${String(CUSTOMER_NOTES_MAX)} notes; delete an old one first.`,
      )
    const staff = deskStaff(this.actors)
    const note = await tx.customerNote.create({
      data: this.mapper.createCustomerNoteFromDto(body, {
        centreId: profile.centreId,
        customerProfileId: customerId,
        authorStaffId: staff.staffMemberId,
        updatedBy: staff.userAccountId,
      }),
      select: CARD_NOTE_SELECT,
    })
    await this.audit.record(tx, {
      entityType: 'CustomerNote',
      entityId: note.id,
      oldValues: null,
      newValues: { noteId: note.id, customerProfileId: customerId },
    })
    return this.cards.mapCustomerNoteToDto(note, deskViewer(staff))
  }

  /** Idempotent: an already deleted note → 204; unknown, another customer's or another centre's → 404. */
  @Transactional()
  async delete(customerId: string, noteId: string): Promise<void> {
    const tx = this.txHost.tx
    await this.lock.share(tx, customerId)
    const own = { id: noteId, customerProfileId: customerId }
    const note = await tx.customerNote.findFirst({ where: own, select: { id: true, authorStaffId: true } })
    if (note === null) {
      // The soft-delete filter adds `deletedAt: null` before this where, so this reads the deleted rows only.
      await tx.customerNote.findFirstOrThrow({ where: { ...own, deletedAt: { not: null } }, select: { id: true } })
      return
    }
    const staff = deskStaff(this.actors)
    if (staff.role !== StaffRoleEnum.CENTRE_ADMIN && note.authorStaffId !== staff.staffMemberId)
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCodeEnum.FORBIDDEN,
        'Only the author or a centre admin can delete this note.',
      )
    // `deletedAt: null` again: a concurrent delete that won makes this one P2025 → 404, never a second entry.
    await tx.customerNote.softDelete({ id: note.id, deletedAt: null })
    await this.audit.record(tx, {
      entityType: 'CustomerNote',
      entityId: note.id,
      oldValues: { noteId: note.id, customerProfileId: customerId },
      newValues: null,
    })
  }
}
