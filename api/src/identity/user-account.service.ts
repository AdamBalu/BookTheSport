import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../generated/prisma'
import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

type Tx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

const UNIQUE_VIOLATION = '23505'

/** E-mail normalisation everywhere in the api (design §6): trimmed and lower-cased. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

/** The SQL state behind a failed raw query, as the driver adapter reports it (`P2010`). */
function rawQuerySqlState(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2010') return undefined
  const cause: unknown = (error.meta?.driverAdapterError as { cause?: unknown } | undefined)?.cause
  const code = cause && typeof cause === 'object' && 'originalCode' in cause ? cause.originalCode : undefined
  return typeof code === 'string' ? code : undefined
}

/** The platform-level identity mirror (ADR-0018 draft): written only through `app_sync_user_account`. */
@Injectable()
export class UserAccountService {
  /**
   * Upserts the UserAccount of the token's subject (e-mail and name mirrored) and returns its id. A token without an
   * e-mail is refused; an e-mail another subject holds answers 409 ACCOUNT_CONFLICT.
   */
  async sync(tx: Tx, token: AuthenticatedUser): Promise<string> {
    const email = normalizeEmail(token.email)
    if (!email) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.EMAIL_NOT_VERIFIED, 'The sign-in carries no e-mail.')
    }
    const firstName = token.firstname || null
    const lastName = token.lastname || null
    try {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT app_sync_user_account(${token.id}, ${email}, ${firstName}, ${lastName})::text AS id`
      if (!row) throw new Error('app_sync_user_account returned no row.')
      return row.id
    } catch (err: unknown) {
      if (rawQuerySqlState(err) === UNIQUE_VIOLATION) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.ACCOUNT_CONFLICT,
          'Another account already uses this e-mail address.',
        )
      }
      throw err
    }
  }
}
