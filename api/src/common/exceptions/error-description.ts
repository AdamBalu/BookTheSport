import { HttpException } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'

/**
 * NFR-11: what may be logged or sent to Sentry about an error. Prisma messages quote the failing query, so a Prisma
 * error is described by its name, code and model only; an HttpException's message is ours and safe.
 */
export function describeError(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const model = typeof error.meta?.modelName === 'string' ? ` on ${error.meta.modelName}` : ''
    return `${error.name} ${error.code}${model}`
  }
  if (error instanceof Error && error.name.startsWith('PrismaClient')) return error.name
  if (error instanceof HttpException) return error.message
  return error instanceof Error ? error.message : String(error)
}

/** The error to capture: Prisma errors are replaced by their description, keeping the stack. */
export function toCapturableError(error: unknown): Error {
  if (error instanceof Error && error.name.startsWith('PrismaClient')) {
    const safe = new Error(describeError(error))
    safe.name = error.name
    // The original stack starts with the (multi-line) message: keep only its frames.
    const frames = (error.stack ?? '').split('\n').filter((line) => line.trimStart().startsWith('at '))
    safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n')
    return safe
  }
  return error instanceof Error ? error : new Error(String(error))
}
