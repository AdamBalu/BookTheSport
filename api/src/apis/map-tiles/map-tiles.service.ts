import { HttpService } from '@nestjs/axios'
import { Injectable } from '@nestjs/common'
import { firstValueFrom } from 'rxjs'
import sharp, { OverlayOptions } from 'sharp'

import { AppConfigService } from '../../config/app-config.service'

/** Design §5: z16, 3 × 2 tiles stitched, cropped to 768 × 320, a pin at the point. */
const ZOOM = 16
const TILE = 256
const COLUMNS = 3
const ROWS = 2
const MAP_WIDTH = COLUMNS * TILE
const MAP_HEIGHT = 320
/** Web Mercator stops here; the database allows ±90. */
const MAX_LATITUDE = 85.05112878
/** A tile is 256 × 256; a decoder never gets more than a few of those. */
const MAX_TILE_PIXELS = 4 * TILE * TILE
/** What a tile server may answer; anything else (SVG, GIF, HTML error pages) is refused. */
const TILE_FORMATS: readonly string[] = ['png', 'jpeg', 'webp']
/** The whole render, decoding included, ends within this many per-tile timeouts. */
const RENDER_DEADLINE_TIMEOUTS = 2

const PIN_WIDTH = 32
const PIN_HEIGHT = 44
/** The base accent (`tokens.light.accent`) with a white rim: readable on any map. */
const PIN_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${String(PIN_WIDTH)}" height="${String(PIN_HEIGHT)}" ` +
    'viewBox="0 0 32 44"><path d="M16 42C16 42 3 26 3 16a13 13 0 0 1 26 0c0 10-13 26-13 26z" fill="#0F7C6E" ' +
    'stroke="#FFFFFF" stroke-width="2.5"/><circle cx="16" cy="16" r="5" fill="#FFFFFF"/></svg>',
)

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

interface TileRef {
  x: number
  y: number
  left: number
  top: number
}

/**
 * The static map of a centre's public page (ADR-0029 draft): rendered once when the location is saved and stored as a
 * Document, so viewers' addresses never reach a third party. Throws on any tile failure; the caller decides.
 */
@Injectable()
export class MapTilesService {
  constructor(
    private readonly http: HttpService,
    private readonly config: AppConfigService,
  ) {}

  /** A 768 × 320 PNG around the point, the pin's tip on the point; rejects past the render deadline. */
  async renderStaticMap(lat: number, lon: number): Promise<Buffer> {
    const deadline = AbortSignal.timeout(RENDER_DEADLINE_TIMEOUTS * this.config.mapTiles.timeoutMs)
    const tilesPerSide = 2 ** ZOOM
    const worldX = ((lon + 180) / 360) * tilesPerSide * TILE
    const latRad = (clamp(lat, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI) / 180
    const worldY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * tilesPerSide * TILE

    const pointTileX = Math.floor(worldX / TILE)
    const pointTileY = Math.floor(worldY / TILE)
    // The point's tile in the middle column; the row pair is the one the point is nearer the middle of.
    const firstX = pointTileX - 1
    const nearTop = worldY - pointTileY * TILE < TILE / 2
    const firstY = clamp(nearTop ? pointTileY - 1 : pointTileY, 0, tilesPerSide - ROWS)

    const refs: TileRef[] = []
    for (let row = 0; row < ROWS; row++) {
      for (let column = 0; column < COLUMNS; column++) {
        const x = (((firstX + column) % tilesPerSide) + tilesPerSide) % tilesPerSide
        refs.push({ x, y: firstY + row, left: column * TILE, top: row * TILE })
      }
    }
    const tiles = await Promise.all(refs.map((ref) => this.tile(ref, deadline)))
    deadline.throwIfAborted()
    const stitched = await sharp({
      create: { width: MAP_WIDTH, height: ROWS * TILE, channels: 3, background: '#FFFFFF' },
    })
      .composite(tiles)
      .png()
      .toBuffer()

    const pointX = worldX - firstX * TILE
    const pointY = worldY - firstY * TILE
    const top = Math.round(clamp(pointY - MAP_HEIGHT / 2, 0, ROWS * TILE - MAP_HEIGHT))
    const pin: OverlayOptions = {
      input: PIN_SVG,
      left: Math.round(clamp(pointX - PIN_WIDTH / 2, 0, MAP_WIDTH - PIN_WIDTH)),
      top: Math.round(clamp(pointY - top - PIN_HEIGHT, 0, MAP_HEIGHT - PIN_HEIGHT)),
    }
    // sharp extracts before it composites: the pin is placed in the cropped image's coordinates.
    const map = await sharp(stitched)
      .extract({ left: 0, top, width: MAP_WIDTH, height: MAP_HEIGHT })
      .composite([pin])
      .png()
      .toBuffer()
    deadline.throwIfAborted()
    return map
  }

  /** One raster tile (PNG, JPEG or WebP by its bytes), normalised to 256 × 256 (a server may answer high-dpi tiles). */
  private async tile(ref: TileRef, deadline: AbortSignal): Promise<OverlayOptions> {
    const url = this.config.mapTiles.urlTemplate
      .replace('{z}', String(ZOOM))
      .replace('{x}', String(ref.x))
      .replace('{y}', String(ref.y))
    const { data } = await firstValueFrom(this.http.get<ArrayBuffer>(url, { signal: deadline }))
    const bytes = Buffer.from(data)
    const { format } = await sharp(bytes, { limitInputPixels: MAX_TILE_PIXELS }).metadata()
    if (!TILE_FORMATS.includes(format)) throw new Error(`A map tile is not a raster image (${format}).`)
    const input = await sharp(bytes, { limitInputPixels: MAX_TILE_PIXELS })
      .resize(TILE, TILE, { fit: 'fill' })
      .png()
      .toBuffer()
    return { input, left: ref.left, top: ref.top }
  }
}
