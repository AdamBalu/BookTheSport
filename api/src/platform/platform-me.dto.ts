import { ApiProperty } from '@nestjs/swagger'

/** The caller's own identity, as mirrored from the token: the one platform DTO with an e-mail (design §7). */
export class PlatformMeDto {
  @ApiProperty()
  email: string

  @ApiProperty({ type: String, nullable: true })
  firstName: string | null

  @ApiProperty({ type: String, nullable: true })
  lastName: string | null

  /** The first `CENTRE_BASE_DOMAINS` entry: a centre without a custom domain is served at `<slug>.<it>`. */
  @ApiProperty()
  centreBaseDomain: string
}
