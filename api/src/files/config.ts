export const FILES_TAG = 'files'
export const DOCUMENT_PARAM = 'documentId'

/** The api's path prefix as browsers see it (ADR-0009: the web proxies `/api` to the api, same origin). */
export const BROWSER_API_PREFIX = '/api'

/** The browser-facing URL of a public Document, as DTOs carry it. */
export const browserFileUrl = (documentId: string): string => `${BROWSER_API_PREFIX}/${FILES_TAG}/${documentId}`
