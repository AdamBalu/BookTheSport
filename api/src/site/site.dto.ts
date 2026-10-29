import { ApiProperty } from '@nestjs/swagger'

import { SiteDetailsDto } from './details/site-details.dto'
import { SiteLookDto } from './look/site-look.dto'
import { CentrePhotoDto } from './photos/site-photos.dto'

/** Everything the centre admin edits on the look and details screens, in one read (design §7 `GET /site`). */
export class SiteAdminDto {
  @ApiProperty({ type: SiteLookDto })
  look: SiteLookDto

  @ApiProperty({ type: SiteDetailsDto })
  details: SiteDetailsDto

  /** In display order. */
  @ApiProperty({ type: [CentrePhotoDto] })
  photos: CentrePhotoDto[]
}
