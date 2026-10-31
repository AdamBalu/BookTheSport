import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../generated/prisma'
import { KeycloakUserReader } from '../apis/keycloak-admin/keycloak-user.reader'
import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { CustomLogger } from '../logging/logger.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

type Tx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

const UNIQUE_VIOLATION = '23505'
/** What `app_sync_user_account` raises for a subject whose erasure was requested (customer-data-gdpr design §3.3). */
const ERASURE_PENDING = 'BTS01'

/**
 * The e-mail a mirror of a deleted Keycloak user is released to: unique per account, and never a real address (the
 * `.invalid` TLD is reserved, RFC 2606), so it can never collide with or claim anything.
 */
const tombstoneEmail = (accountId: string): string => `deleted+${accountId}@invalid`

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

/** The refusal `syncIdentity` answers for a subject in erasure. */
export const isErasurePending = (err: unknown): boolean =>
  err instanceof AppException && err.code === ErrorCodeEnum.ACCOUNT_ERASURE_PENDING

/** The platform-level identity mirror (ADR-0018 draft): written only through `app_sync_user_account`. */
@Injectable()
export class UserAccountService {
  constructor(
    private readonly keycloak: KeycloakUserReader,
    private readonly logger: CustomLogger,
  ) {}

  /**
   * Upserts the UserAccount of the token's subject (e-mail and name mirrored) and returns its id. A token without an
   * e-mail is refused; an e-mail another subject holds answers 409 ACCOUNT_CONFLICT; a subject in erasure answers 409
   * ACCOUNT_ERASURE_PENDING, so a still-valid token can neither re-create the mirror nor onboard again.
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
   * (design §6 `POST /staff` step 3). The e-mail must be non-empty; the function stores it normalised. The step must
   * run in READ COMMITTED (the default of every transaction here): the function's re-read and retry for concurrent
   * first syncs rely on a new snapshot per statement.
   */
  async syncIdentity(tx: Tx, identity: AccountIdentity): Promise<string> {
    const { subject, email, firstName, lastName } = identity
    try {
      const [row] = await tx.$queryRaw<{ id: string | null }[]>`
        SELECT app_sync_user_account(${subject}, ${email}, ${firstName}, ${lastName})::text AS id`
      if (!row?.id) throw new Error('app_sync_user_account returned no account id.')
      return row.id
    } catch (err: unknown) {
      const sqlState = rawQuerySqlState(err)
      if (sqlState === UNIQUE_VIOLATION) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.ACCOUNT_CONFLICT,
          'Another account already uses this e-mail address.',
        )
      }
      if (sqlState === ERASURE_PENDING) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.ACCOUNT_ERASURE_PENDING,
          'This account is being deleted.',
        )
      }
      throw err
    }
  }

  /**
   * Design §10 T6, the stale mirror: an `ACCOUNT_CONFLICT` can mean that the mirror of the e-mail's holder is out of
   * date — they changed their e-mail in Keycloak and have not signed in since, or their Keycloak user was deleted. The
   * holder is re-read from Keycloak, outside any transaction, and repaired in its own step: re-synced to its current
   * e-mail, or, when Keycloak no longer has it, given a tombstone e-mail (its profiles and memberships stay with it).
   * True when the e-mail is free afterwards, so the caller retries its sync once; false when the holder still has it or
   * cannot be repaired.
   */
  async releaseStaleEmail(step: AccountStep, email: string): Promise<boolean> {
    const wanted = normalizeEmail(email)
    const holder = await step((tx) =>
      tx.userAccount.findUnique({
        where: { email: wanted },
        select: { id: true, keycloakSubject: true, firstName: true, lastName: true },
      }),
    )
    if (!holder) return true
    // Null only on Keycloak's own "user not found": an unknown realm or a misrouted call answers 503 and changes nothing.
    const user = await this.keycloak.findUser(holder.keycloakSubject)
    let repair: AccountIdentity
    let code: string
    if (user) {
      const current = normalizeEmail(user.email)
      if (!current || current === wanted) return false
      repair = { subject: user.id, email: current, firstName: user.firstName, lastName: user.lastName }
      code = 'ACCOUNT_MIRROR_RESYNCED'
    } else {
      repair = {
        subject: holder.keycloakSubject,
        email: tombstoneEmail(holder.id),
        firstName: holder.firstName,
        lastName: holder.lastName,
      }
      code = 'ACCOUNT_MIRROR_RELEASED'
    }
    try {
      await step((tx) => this.syncIdentity(tx, repair))
    } catch (err: unknown) {
      // The holder's new e-mail is held by yet another stale mirror: one repair per request, never a chain. A holder in
      // erasure gives its e-mail up through the erasure's own strip step, never here.
      if (isAccountConflict(err) || isErasurePending(err)) return false
      throw err
    }
    this.logger.log({ message: 'Stale account mirror repaired', code, userAccountId: holder.id })
    return true
  }
}
