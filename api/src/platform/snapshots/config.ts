/** Under `PLATFORM_TAG` (design §7): `centres/:centreId/snapshots`, `restores`, `restores/:restoreId`. */
export const CENTRE_PARAM = 'centreId'
export const SNAPSHOTS_PATH = `centres/:${CENTRE_PARAM}/snapshots`
export const RESTORES_PATH = 'restores'
export const RESTORE_PARAM = 'restoreId'
