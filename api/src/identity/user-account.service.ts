import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../generated/prisma'
import { KeycloakUser } from '../apis/keycloak-admin/keycloak-admin.dto'
import { KeycloakUserReader } from '../apis/keycloak-admin/keycloak-user.reader'
import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { CustomLogger } from '../logging/logger.service'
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

/** What `app_sync_user_account` mirrors: the Keycloak user id (token `sub`), its e-mail and name. */
interface AccountIdentity {
  subject: string
  email: string
  firstName: string | null
  lastName: string | null
}

/** Runs `fn` as one database step (e.g. a `TenantDb.run` of the request's centre). */
export type AccountStep = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>

/** The conflict `syncIdentity` answers when another subject's mirror holds the e-mail. */
export const isAccountConflict = (err: unknown): boolean =>
  err instanceof AppException && err.code === ErrorCodeEnum.ACCOUNT_CONFLICT

/** The platform-level identity mirror (ADR-0018 draft): written only through `app_sync_user_account`. */
@Injectable()
export class UserAccountService {
  constructor(
    private readonly keycloak: KeycloakUserReader,
    private readonly logger: CustomLogger,
  ) {}

  /**
   * Upserts the UserAccount of the token's subject (e-mail and name mirrored) and returns its id. A token without an
   * e-mail is refused; an e-mail another subject holds answers 409 ACCOUNT_CONFLICT.
   */
  sync(tx: Tx, token: AuthenticatedUser): Promise<string> {
    const email = normalizeEmail(token.email)
    if (!email) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.EMAIL_NOT_VERIFIED, 'The sign-in carries no e-mail.')
    }
    return this.syncIdentity(tx, {
      subject: token.id,
      email,
      firstName: token.firstname || null,
      lastName: token.lastname || null,
    })
  }

  /**
   * The same upsert from identity data that is not a token: the Keycloak user a staff invitation found or created
   * (design §6 `POST /staff` step 3). The e-mail must be non-empty; the function stores it normalised.
   */
  async syncIdentity(tx: Tx, identity: AccountIdentity): Promise<string> {
    const { subject, email, firstName, lastName } = identity
    try {
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT app_sync_user_account(${subject}, ${email}, ${firstName}, ${lastName})::text AS id`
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

  /**
   * Design §10 T6, the stale mirror: an `ACCOUNT_CONFLICT` can mean that the mirror of the e-mail's holder is out of
   * date (they changed their e-mail in Keycloak and have not signed in since). The holder is re-read from Keycloak,
   * outside any transaction, and re-synced in its own step. True when the e-mail is free afterwards, so the caller
   * retries its sync once; false when the holder still has it, is gone from Keycloak, or cannot be synced.
   */
  async releaseStaleEmail(step: AccountStep, email: string): Promise<boolean> {
    const wanted = normalizeEmail(email)
    const holder = await step((tx) =>
      tx.userAccount.findUnique({ where: { email: wanted }, select: { keycloakSubject: true } }),
    )
    if (!holder) return true
    let user: KeycloakUser
    try {
      user = await this.keycloak.getUser(holder.keycloakSubject)
    } catch (err: unknown) {
      if (!(err instanceof NotFoundException)) throw err
      // A mirror of a deleted Keycloak user keeps its e-mail: releasing it needs a decision (open question, T6).
      this.logger.warn({ message: 'E-mail held by a deleted account', code: 'ACCOUNT_CONFLICT_DELETED_HOLDER' })
      return false
    }
    const current = normalizeEmail(user.email)
    if (!current || current === wanted) return false
    try {
      await step((tx) =>
        this.syncIdentity(tx, {
          subject: user.id,
          email: current,
          firstName: user.firstName,
          lastName: user.lastName,
        }),
      )
    } catch (err: unknown) {
      // The holder's new e-mail is held by yet another stale mirror: one repair per request, never a chain.
      if (isAccountConflict(err)) return false
      throw err
    }
    this.logger.log({ message: 'Stale account mirror re-synced', code: 'ACCOUNT_MIRROR_RESYNCED' })
    return true
  }
}
