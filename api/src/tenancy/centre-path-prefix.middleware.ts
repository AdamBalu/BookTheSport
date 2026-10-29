import { NextFunction, Request, Response } from 'express'

/** `/c/<slug>/rest` (dev and test only, ADR-0009). The slug format itself is checked by `CentreResolver`. */
const PATH_PREFIX = /^\/c\/([a-z0-9-]{1,63})(?=[/?]|$)/

const prefixSlugs = new WeakMap<Request, string>()

/**
 * Plain Express middleware, registered by `configureApp` before Nest routing (design risk 1): strips the prefix from
 * `req.url` so the routes stay prefix-free, and remembers the slug for `CentreResolver`.
 */
export function centrePathPrefixMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const match = PATH_PREFIX.exec(req.url)
  const slug = match?.[1]
  if (match && slug) {
    prefixSlugs.set(req, slug)
    // `/c/jih/x?q` → `/x?q`, `/c/jih?q` → `/?q`, `/c/jih` → `/`.
    const rest = req.url.slice(match[0].length)
    req.url = rest.startsWith('/') ? rest : `/${rest}`
  }
  next()
}

export const getPathPrefixSlug = (req: Request): string | undefined => prefixSlugs.get(req)
