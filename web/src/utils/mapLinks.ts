import type { PublicLocationDto } from 'src/api/model'

// Mapy.com URL API, route planning (developer.mapy.com "Mapy.cz URL"): `end` is "lon,lat"; the app asks for the start.
const MAPY_ROUTE_URL = 'https://mapy.com/fnc/v1/route'

export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright'

export const routeUrl = ({ latitude, longitude }: PublicLocationDto) =>
  `${MAPY_ROUTE_URL}?end=${String(longitude)},${String(latitude)}`
