import { Injectable } from '@nestjs/common'

import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { ownProfileId } from '../../customer/own-profile'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { CodeActor } from './code-attempts'
import { CodeAttemptsService } from './code-attempts.service'
import { CodeGate } from './code-gate.service'
import { CodeCheckDto, CodeCheckReqDto, DeskCodeCheckReqDto } from './codes.dto'
import { CodeKindEnum, CodeReasonEnum } from './codes.enum'

const NO_VOUCHER = { last4: null, remainingMinor: null, validUntil: null }
const answer = (kind: CodeKindEnum | null, reason: CodeReasonEnum | null): CodeCheckDto => ({
  kind,
  reason,
  ...NO_VOUCHER,
})

/**
 * `POST /codes/check` and `POST /reception/codes/check` (passes design §7). A wrong code is an answer here, not a
 * refusal, so nothing rolls back; the failure is still counted in its own transaction, after the read.
 */
@Injectable()
export class CodesService {
  constructor(
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly tenantDb: TenantDb,
    private readonly gate: CodeGate,
    private readonly attempts: CodeAttemptsService,
  ) {}

  /** The customer's check: for one activity, as the caller's profile. Voucher figures come from `/booking/price`. */
  check(body: CodeCheckReqDto, ip: string): Promise<CodeCheckDto> {
    const centre = this.centre()
    const { subject } = this.actors.get()
    return this.checked(
      centre,
      async (tx) => ({ customerProfileId: await ownProfileId(tx, { subject, centreId: centre.id }), ip }),
      body.code,
      body.activityId,
      false,
    )
  }

  /** The desk's check: staff count per account, and a usable voucher answers its figures. */
  checkAtDesk(body: DeskCodeCheckReqDto, ip: string): Promise<CodeCheckDto> {
    const staffId = this.actors.get().staff?.staffMemberId
    if (staffId === undefined) throw new Error('The desk checks a code as a staff actor (Access.staff).')
    return this.checked(
      this.centre(),
      () => Promise.resolve({ customerProfileId: null, ip, staffId }),
      body.code,
      null,
      true,
    )
  }

  private async checked(
    centre: ResolvedCentre,
    actorOf: (tx: TenantTx) => Promise<CodeActor>,
    code: string,
    activityId: string | null,
    desk: boolean,
  ): Promise<CodeCheckDto> {
    const { dto, wrong } = await this.tenantDb.run(centre.id, async (tx) => {
      const actor = await actorOf(tx)
      const now = new Date()
      const resolved = await this.gate.resolve(tx, code, actor, now)
      if (resolved.kind === 'refused')
        return {
          dto: answer(resolved.of === 'voucher' ? CodeKindEnum.VOUCHER : null, resolved.reason),
          wrong: resolved.of === null ? actor : null,
        }
      if (resolved.kind === 'voucher') {
        const { last4, remainingMinor, validUntil } = resolved.voucher
        return {
          dto: {
            kind: CodeKindEnum.VOUCHER,
            reason: null,
            ...(desk ? { last4, remainingMinor, validUntil } : NO_VOUCHER),
          },
          wrong: null,
        }
      }
      const reason = await this.gate.discountRefusal(tx, resolved.code, {
        activityId,
        customerProfileId: actor.customerProfileId,
        now,
      })
      return { dto: answer(CodeKindEnum.DISCOUNT, reason), wrong: null }
    })
    if (wrong !== null) await this.attempts.fail(centre.id, wrong)
    return dto
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A code route ran without a resolved centre.')
    return centre
  }
}
