import { ApiProperty, ApiSchema } from '@nestjs/swagger'

/** A paired entrance tablet as the rules screen lists it (check-in design §4.2). */
export class KioskDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ format: 'date-time' })
  createdAt: string

  /** Who paired it: first name and last initial; null while the member is not activated (ADR-0023). */
  @ApiProperty({ type: String, nullable: true })
  createdByName: string | null

  /** Null until its first self check-in. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt: string | null
}

/** `POST /reception/check-in/kiosks`: the only answer that ever carries the token. */
export class PairedKioskDto {
  @ApiProperty({ type: KioskDto })
  kiosk: KioskDto

  /** 43 base64url characters, returned once and never again; only its sha256 is stored. */
  @ApiProperty({ minLength: 43, maxLength: 43 })
  token: string
}

/** Declared so that the global `ValidationPipe` answers 400 to any property a client sends (check-in design §11.1). */
@ApiSchema({ description: 'Pairing takes no input: the server creates the token.' })
export class PairKioskDto {}
