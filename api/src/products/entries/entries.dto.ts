import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsEnum, IsString, IsUUID, Matches, ValidateBy, ValidateIf } from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'
import { EntryNoteKindEnum, EntryOptionKindEnum, EntryOutcomeEnum, EntryViaEnum } from './entries.enum'

/** The entry code's shape: 32 random bytes, base64url, as the booking's code. */
const ENTRY_CODE = /^[A-Za-z0-9_-]{43}$/

/** This field goes without `other`: the body names one of the two, never both. */
const Without = (other: string) =>
  ValidateBy({
    name: 'without',
    validator: {
      validate: (_value: unknown, args) => (args?.object as Record<string, unknown> | undefined)?.[other] === undefined,
      defaultMessage: (args) => `${args?.property ?? 'This field'} must be sent without ${other}.`,
    },
  })

/**
 * `POST /reception/entries/arrive`: exactly one of a scanned code (only ever in this body, never in a URL or a log) and a
 * customer picked at the desk; neither or both is 400 VALIDATION_FAILED.
 */
export class EntryArriveDto {
  @ApiProperty({ required: false, pattern: ENTRY_CODE.source })
  @ValidateIf((dto: EntryArriveDto) => dto.customerProfileId === undefined || dto.qr !== undefined)
  @IsString()
  @Matches(ENTRY_CODE)
  qr?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((dto: EntryArriveDto) => dto.qr === undefined || dto.customerProfileId !== undefined)
  @IsUUID()
  @Without('qr')
  customerProfileId?: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string
}

/** `POST /reception/entries`: a pass with its service, or a membership; anything else is 400 VALIDATION_FAILED. */
export class EntryTakeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerProfileId: string

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((dto: EntryTakeDto) => dto.membershipId === undefined || dto.passId !== undefined)
  @IsUUID()
  @Without('membershipId')
  passId?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((dto: EntryTakeDto) => dto.membershipId === undefined || dto.allowanceId !== undefined)
  @IsUUID()
  @Without('membershipId')
  allowanceId?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((dto: EntryTakeDto) => dto.membershipId !== undefined)
  @IsUUID()
  membershipId?: string

  @ApiProperty({ enum: EntryViaEnum, enumName: 'EntryVia' })
  @IsEnum(EntryViaEnum)
  via: EntryViaEnum

  /** The desk knows of today's entry and takes another. Without it, an entry today is 409 `CONFLICT` [lastEntryAt]. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  allowSecond?: boolean

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string
}

/** One thing an entry can be taken from, in the dropdown's order (design §6.1). */
export class EntryOptionDto {
  @ApiProperty({ enum: EntryOptionKindEnum, enumName: 'EntryOptionKind' })
  kind: EntryOptionKindEnum

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  passId: string | null

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  allowanceId: string | null

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  membershipId: string | null

  /** The product's name (raw text, XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: 'integer', nullable: true })
  available: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  granted: number | null

  @ApiProperty({ type: String, format: 'date', nullable: true })
  validUntil: string | null
}

/** One entry on today's list or in the panel. */
export class EntryRowDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: String, format: 'date-time' })
  at: string

  @ApiProperty({ format: 'uuid' })
  customerProfileId: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  passName: string | null

  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: String, nullable: true })
  membershipName: string | null

  /** What the service has left now; null for a membership. */
  @ApiProperty({ type: 'integer', nullable: true })
  remaining: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  granted: number | null

  @ApiProperty({ enum: EntryViaEnum, enumName: 'EntryVia' })
  via: EntryViaEnum

  @ApiProperty()
  undoable: boolean
}

/** A document finding, shown beside the entry; it never blocks one. */
export class EntryNoteDto {
  @ApiProperty({ enum: EntryNoteKindEnum, enumName: 'EntryNoteKind' })
  kind: EntryNoteKindEnum

  @ApiProperty()
  groupName: string

  @ApiProperty({ type: String, format: 'date', nullable: true })
  date: string | null
}

/** The panel at the desk (design §10): a logged personal-data view (`entry_view`). */
export class EntryViewDto {
  @ApiProperty({ enum: EntryOutcomeEnum, enumName: 'EntryOutcome' })
  outcome: EntryOutcomeEnum

  @ApiProperty({ format: 'uuid' })
  customerProfileId: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty()
  blocked: boolean

  @ApiProperty({ type: [EntryOptionDto] })
  options: EntryOptionDto[]

  /** On `entered` and `undone`. */
  @ApiProperty({ type: EntryRowDto, nullable: true })
  entry: EntryRowDto | null

  /** On `already_today`. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastEntryAt: string | null

  /** On `nothing`, when a pass has ended. */
  @ApiProperty({ type: String, nullable: true })
  endedPassName: string | null

  @ApiProperty({ type: String, format: 'date', nullable: true })
  endedOn: string | null

  @ApiProperty({ type: [EntryNoteDto] })
  notes: EntryNoteDto[]
}

/** This centre-local day's live entries, newest first and cut at a hundred; `total` counts them all. */
export class TodayEntriesDto {
  @ApiProperty({ type: String, format: 'date' })
  date: string

  @ApiProperty({ type: [EntryRowDto] })
  entries: EntryRowDto[]

  @ApiProperty({ type: 'integer' })
  total: number
}
