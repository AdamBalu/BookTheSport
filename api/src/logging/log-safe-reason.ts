/**
 * An error's reason, fit for a log line and Sentry. A Prisma error's message can carry what the database said, a failing
 * row's column values included, so of those only the name and the code go out (payments design: no customer data in a log).
 */
export const logSafeReason = (err: unknown): string => {
  if (!(err instanceof Error)) return String(err)
  if (!err.name.startsWith('PrismaClient')) return err.message
  const { code } = err as Error & { code?: unknown }
  return typeof code === 'string' ? `${err.name} ${code}` : err.name
}
