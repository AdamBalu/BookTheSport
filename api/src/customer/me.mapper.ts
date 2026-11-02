import { Injectable } from '@nestjs/common'

import { BookingPickMode, ConsentRecord, CustomerProfile, Language, Person, UserAccount } from '../../generated/prisma'
import { ActorContext } from '../auth/authorization/actor-context.store'
import { StaffAccess } from '../auth/authorization/staff-access.reader'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { LocalDate } from '../catalogue/availability/local-time'
import { LanguageEnum } from '../centre/centre-context.enum'
import { DocumentMembershipRow, documentStatuses } from './document-status'
import { MeDto, MeStaffDto, MyProfileCreatedDto, MyProfileDto } from './me.dto'
import { PreferredPickModeEnum } from './me.enum'

const LANGUAGES: Record<Language, LanguageEnum> = { cs: LanguageEnum.CS, en: LanguageEnum.EN }
const PICK_MODES: Record<BookingPickMode, PreferredPickModeEnum> = {
  calendar: PreferredPickModeEnum.CALENDAR,
  time_slots: PreferredPickModeEnum.TIME_SLOTS,
}

/** A profile with its `self` person and its latest marketing consent (if any), as `MeService` loads it. */
export type ProfileWithSelf = CustomerProfile & {
  people: Pick<Person, 'firstName' | 'lastName'>[]
  consents: Pick<ConsentRecord, 'granted'>[]
  groupMemberships: DocumentMembershipRow[]
}

/** What a profile is read with: the moment, for its document statuses, and the centre's reminder lead. */
export interface ProfileExtra {
  now: Date
  today: LocalDate
  reminderLeadHours: number
  /** Studentský status: off, a customer sees no document (centre modules design §7.3). The rows stay. */
  documentsOn: boolean
}
interface MeExtra extends ProfileExtra {
  actor: ActorContext
  claimableProfile: boolean
}
interface ProfileCreatedExtra extends ProfileExtra {
  claimed: boolean
  deskProfileHint: boolean
}

@Injectable()
export class MeMapper {
  mapMeToDto(account: UserAccount, profile: ProfileWithSelf | null, extra: MeExtra): MeDto {
    return {
      account: {
        id: account.id,
        email: account.email,
        emailVerified: extra.actor.emailVerified,
        firstName: account.firstName,
        lastName: account.lastName,
      },
      profile: profile ? this.mapProfileToDto(profile, extra) : null,
      claimableProfile: extra.claimableProfile,
      staff: extra.actor.staff ? this.mapStaffToDto(extra.actor.staff) : null,
      platformAdmin: extra.actor.platformAdmin,
      twoFactor: extra.actor.twoFactor,
      support: extra.actor.support
        ? { grantId: extra.actor.support.grantId, validUntil: extra.actor.support.validUntil }
        : null,
    }
  }

  mapProfileToDto(profile: ProfileWithSelf, extra: ProfileExtra): MyProfileDto {
    const self = profile.people[0]
    return {
      id: profile.id,
      customerNumber: profile.customerNumber,
      firstName: self?.firstName ?? '',
      lastName: self?.lastName ?? '',
      email: profile.emailNormalized,
      phone: profile.phoneE164,
      language: LANGUAGES[profile.language],
      marketingConsent: profile.consents[0]?.granted ?? false,
      preferredPickMode: profile.preferredPickMode === null ? null : PICK_MODES[profile.preferredPickMode],
      documentStatuses: extra.documentsOn ? documentStatuses(profile.groupMemberships, extra.today, extra.now) : [],
      reminderEmails: profile.reminderEmails,
      reminderLeadHours: extra.reminderLeadHours,
    }
  }

  mapProfileCreatedToDto(profile: ProfileWithSelf, extra: ProfileCreatedExtra): MyProfileCreatedDto {
    const dto = this.mapProfileToDto(profile, extra)
    return {
      id: dto.id,
      customerNumber: dto.customerNumber,
      firstName: dto.firstName,
      lastName: dto.lastName,
      email: dto.email,
      phone: dto.phone,
      language: dto.language,
      marketingConsent: dto.marketingConsent,
      preferredPickMode: dto.preferredPickMode,
      documentStatuses: dto.documentStatuses,
      reminderEmails: dto.reminderEmails,
      reminderLeadHours: dto.reminderLeadHours,
      claimed: extra.claimed,
      deskProfileHint: extra.deskProfileHint,
    }
  }

  private mapStaffToDto(staff: StaffAccess): MeStaffDto {
    const admin = staff.role === StaffRoleEnum.CENTRE_ADMIN
    return {
      staffMemberId: staff.staffMemberId,
      role: staff.role,
      canRefund: admin || staff.canRefund,
      canExport: admin || staff.canExport,
    }
  }
}
