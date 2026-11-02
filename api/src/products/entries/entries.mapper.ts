import { Injectable } from '@nestjs/common'

import { CheckInMethod, Prisma } from '../../../generated/prisma'
import { LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { remainingOf } from '../passes/pass-uses.service'
import { EntryNoteDto, EntryRowDto, EntryViewDto } from './entries.dto'
import { EntryOutcomeEnum, EntryViaEnum } from './entries.enum'
import { EntryOption } from './entry-options'

/** What a row of the list and the panel read of an attendance. */
export const ENTRY_ROW_SELECT = {
  id: true,
  day: true,
  method: true,
  checkedInAt: true,
  deletedAt: true,
  person: {
    select: {
      firstName: true,
      lastName: true,
      customerProfileId: true,
      profile: { select: { mergedIntoId: true } },
    },
  },
  activity: { select: { name: true } },
  membership: { select: { product: { select: { name: true } } } },
  passUse: {
    select: {
      allowance: {
        select: {
          usesGranted: true,
          uses: { select: { delta: true } },
          pass: { select: { product: { select: { name: true } } } },
        },
      },
    },
  },
} satisfies Prisma.AttendanceSelect

export type EntryRow = Prisma.AttendanceGetPayload<{ select: typeof ENTRY_ROW_SELECT }>

/** Who the panel is about. */
export interface EntrySubject {
  profileId: string
  /** The survivor and the profiles merged into it: their holdings are one customer's. */
  profileIds: string[]
  personId: string
  firstName: string
  lastName: string
  blocked: boolean
}

export interface EntryViewExtra {
  entry?: EntryRow
  lastEntryAt?: Date
  ended?: { name: string; endedOn: LocalDate } | null
  today: LocalDate
}

@Injectable()
export class EntriesMapper {
  /** An entry can be undone until the end of its centre-local day, once (design §6.3). */
  mapEntryRowToDto(row: EntryRow, today: LocalDate): EntryRowDto {
    const allowance = row.passUse?.allowance
    return {
      id: row.id,
      at: row.checkedInAt.toISOString(),
      customerProfileId: row.person.profile.mergedIntoId ?? row.person.customerProfileId,
      firstName: row.person.firstName,
      lastName: row.person.lastName,
      passName: allowance?.pass.product.name ?? null,
      activityName: row.activity?.name ?? null,
      membershipName: row.membership?.product.name ?? null,
      remaining: allowance ? remainingOf(allowance) : null,
      granted: allowance?.usesGranted ?? null,
      via: row.method === CheckInMethod.desk_scan ? EntryViaEnum.SCAN : EntryViaEnum.MANUAL,
      undoable: row.deletedAt === null && toLocalDate(row.day) === today,
    }
  }

  mapEntryViewToDto(
    outcome: EntryOutcomeEnum,
    subject: EntrySubject,
    options: readonly EntryOption[],
    notes: EntryNoteDto[],
    extra: EntryViewExtra,
  ): EntryViewDto {
    return {
      outcome,
      customerProfileId: subject.profileId,
      firstName: subject.firstName,
      lastName: subject.lastName,
      blocked: subject.blocked,
      options: [...options],
      entry: extra.entry ? this.mapEntryRowToDto(extra.entry, extra.today) : null,
      lastEntryAt: extra.lastEntryAt?.toISOString() ?? null,
      endedPassName: extra.ended?.name ?? null,
      endedOn: extra.ended?.endedOn ?? null,
      notes,
    }
  }
}
