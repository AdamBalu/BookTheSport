import { Injectable } from '@nestjs/common'

import { GroupJoinRule, GroupValidityKind } from '../../../generated/prisma'
import { addDays, fromLocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CheckInFindings, CheckInReasonSource, CheckInSubject } from './check-in-reasons.port'
import { documentFindings, DocumentMembership } from './reason-rules'

/** How far back a membership can still be flagged as expired (`reason-rules.ts` decides exactly). */
const LOOKBACK_DAYS = 366

/**
 * The document reasons and `document_valid` (check-in design §2.2, §5.1): the bookers' non-revoked memberships in
 * non-archived desk-verified document groups. The rule follows the group's join and validity rules, not a "student"
 * flag (architect's call 3). One read over every subject. With Studentský status off, no document is anything to the
 * desk (centre modules design §7.3): the flag comes from the row, as the completion sweep has no request to read it from.
 */
@Injectable()
export class DocumentReasonSource implements CheckInReasonSource {
  readonly name = 'document'

  async evaluate(tx: TenantTx, subjects: readonly CheckInSubject[], now: Date): Promise<Map<string, CheckInFindings>> {
    const earliest = subjects.map((subject) => subject.date).reduce((min, date) => (date < min ? date : min))
    const { centre } = await tx.centreSettings.findFirstOrThrow({
      select: { centre: { select: { moduleStudentStatus: true } } },
    })
    if (!centre.moduleStudentStatus)
      return new Map(subjects.map((subject) => [subject.bookingId, documentFindings([], subject.date)]))
    const rows = await tx.customerGroupMembership.findMany({
      where: {
        customerProfileId: { in: [...new Set(subjects.map((subject) => subject.bookerProfileId))] },
        deletedAt: null,
        group: {
          joinRule: GroupJoinRule.desk_verified,
          validityKind: GroupValidityKind.document,
          archivedAt: null,
          deletedAt: null,
        },
        AND: [
          { OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(addDays(earliest, -LOOKBACK_DAYS)) } }] },
          { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
        ],
      },
      select: {
        id: true,
        customerProfileId: true,
        groupId: true,
        source: true,
        membershipId: true,
        validFrom: true,
        validUntil: true,
        group: { select: { name: true } },
      },
      orderBy: [{ group: { sortOrder: 'asc' } }, { id: 'asc' }],
    })
    const byProfile = new Map<string, DocumentMembership[]>()
    for (const row of rows) {
      const membership: DocumentMembership = {
        id: row.id,
        groupId: row.groupId,
        groupName: row.group.name,
        source: row.source,
        membershipId: row.membershipId,
        validFrom: toLocalDate(row.validFrom),
        validUntil: row.validUntil === null ? null : toLocalDate(row.validUntil),
      }
      byProfile.set(row.customerProfileId, [...(byProfile.get(row.customerProfileId) ?? []), membership])
    }
    return new Map(
      subjects.map((subject) => [
        subject.bookingId,
        documentFindings(byProfile.get(subject.bookerProfileId) ?? [], subject.date),
      ]),
    )
  }
}
