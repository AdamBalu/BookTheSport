import { ApiProperty } from '@nestjs/swagger'
import { IsIn } from 'class-validator'

import {
  SUPPORT_GRANT_HOURS,
  SupportGrantHours,
  SupportGrantStateEnum,
} from '../../auth/authorization/support-grant-state'

/** The requesting platform admin, from their own account (ADR-0018); null once that account is deleted. */
export class SupportGranteeDto {
  /** First and last name from the account mirror; null when Keycloak has none. */
  @ApiProperty({ type: String, nullable: true })
  name: string | null

  @ApiProperty()
  email: string
}

/** XC-20 (customers design §4.2): a platform admin's request for access, as the centre admin sees it. */
export class SupportGrantDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: SupportGranteeDto, nullable: true })
  grantee: SupportGranteeDto | null

  /** Written by the platform admin, shown to the centre admin. */
  @ApiProperty()
  reason: string

  @ApiProperty({ type: Date })
  requestedAt: Date

  @ApiProperty({ enum: SupportGrantStateEnum, enumName: 'SupportGrantState' })
  state: SupportGrantStateEnum

  /** Set once approved: the end of the access. */
  @ApiProperty({ type: Date, nullable: true })
  validUntil: Date | null

  /** The approving staff member's name; null before approval or before they activated their account (ADR-0023). */
  @ApiProperty({ type: String, nullable: true })
  approvedByName: string | null
}

export class ApproveSupportGrantReqDto {
  /** Hours from now: 24, 48 or 72 (architect's call 20). */
  @ApiProperty({ enum: SUPPORT_GRANT_HOURS, type: Number })
  @IsIn(SUPPORT_GRANT_HOURS)
  hours: SupportGrantHours
}
