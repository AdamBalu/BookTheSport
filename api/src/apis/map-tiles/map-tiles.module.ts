import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { MapTilesService } from './map-tiles.service'

/** A tile is a small PNG; anything larger is not a tile. */
const MAX_TILE_BYTES = 1024 * 1024

/** OSM map tiles for the static map image (ADR-0029 draft), fetched server-side only. */
@Module({
  imports: [
    AppConfigModule,
    HttpModule.registerAsync({
      imports: [AppConfigModule],
      useFactory: (configService: AppConfigService) => ({
        timeout: configService.mapTiles.timeoutMs,
        // A tile URL never redirects: a redirect could point the server-side fetch anywhere.
        maxRedirects: 0,
        maxContentLength: MAX_TILE_BYTES,
        // The OSM tile usage policy: an identifying User-Agent on every request.
        headers: { 'User-Agent': configService.mapTiles.userAgent },
        responseType: 'arraybuffer',
        proxy: false,
      }),
      inject: [AppConfigService],
    }),
  ],
  providers: [MapTilesService],
  exports: [MapTilesService],
})
export class MapTilesModule {}
