import { HttpStatus } from '@nestjs/common'
import { delay, http, HttpResponse } from 'msw'
import sharp from 'sharp'

// Literal test/config/.env.test values: a changed client config must fail these handlers, not pass silently.
const TILE_URL = 'http://tiles.bookthesport.test/:z/:x/:y.png'
const USER_AGENT = 'BookTheSport-test/1.0 (+mailto:test@bookthesport.invalid)'
/** Longer than MAP_TILE_TIMEOUT_MS (500). */
const SLOW_MS = 2_000
const TILE = 256
const SVG_TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(TILE)}" height="${String(TILE)}"/>`

interface TileRequest {
  z: number
  x: number
  y: number
  userAgent: string | null
}

/** A tile server: answers a plain 256 × 256 PNG per tile; the switches inject failures. */
class MapTilesFake {
  requests: TileRequest[] = []
  /** Every tile answers 500. */
  down = false
  /** Every tile answers after the client's timeout. */
  slow = false
  /** Every tile answers an SVG: not a raster tile. */
  svg = false

  reset(): void {
    this.requests = []
    this.down = false
    this.slow = false
    this.svg = false
  }
}

export const mapTilesFake = new MapTilesFake()

let tilePng: Promise<Buffer> | undefined
const tile = () =>
  (tilePng ??= sharp({ create: { width: TILE, height: TILE, channels: 3, background: '#E8E4D8' } })
    .png()
    .toBuffer())

export const mapTilesHandlers = [
  http.get(TILE_URL, async ({ request, params }) => {
    const userAgent = request.headers.get('user-agent')
    mapTilesFake.requests.push({ z: Number(params.z), x: Number(params.x), y: Number(params.y), userAgent })
    // The OSM tile policy: no identifying User-Agent, no tile.
    if (userAgent !== USER_AGENT) return new HttpResponse(null, { status: HttpStatus.FORBIDDEN })
    if (mapTilesFake.slow) await delay(SLOW_MS)
    if (mapTilesFake.down) return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
    if (mapTilesFake.svg) return new HttpResponse(SVG_TILE, { headers: { 'Content-Type': 'image/png' } })
    return new HttpResponse(new Uint8Array(await tile()), { headers: { 'Content-Type': 'image/png' } })
  }),
]
