import { Injectable } from '@nestjs/common'

import { SiteDetailsService } from './details/site-details.service'
import { SiteLookService } from './look/site-look.service'
import { SitePhotosService } from './photos/site-photos.service'
import { SiteAdminDto } from './site.dto'

@Injectable()
export class SiteService {
  constructor(
    private readonly looks: SiteLookService,
    private readonly details: SiteDetailsService,
    private readonly photos: SitePhotosService,
  ) {}

  /** One snapshot: the three reads share the request's tenant transaction. */
  async get(): Promise<SiteAdminDto> {
    const look = await this.looks.get()
    const details = await this.details.getDetails()
    const photos = await this.photos.getAll()
    return { look, details, photos }
  }
}
