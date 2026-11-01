import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'

import { activeSupportGrantWhere } from '../../auth/authorization/support-grant.reader'
import { TenantTx } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'

export interface LiveImportGrant {
  grantId: string
  /** The platform admin the centre admin approved: the actor of the batch's audit entries. */
  granteeAccountId: string
}

const notLive = () =>
  new ImportRefusal('GRANT_NOT_LIVE', 'No live support grant of this centre. The centre admin approves one in the app.')

/**
 * Data migration design §2.2 (XC-20): the operator handles the raw file, so every command that touches a centre's data
 * needs that centre admin's existing support grant. One answer for every reason, as the support reads give.
 */
@Injectable()
export class ImportGrantService {
  async assertLive(tx: TenantTx, centreId: string, grantId: string): Promise<LiveImportGrant> {
    if (!isUUID(grantId)) throw notLive()
    const grant = await tx.supportGrant.findFirst({
      where: { ...activeSupportGrantWhere(new Date()), id: grantId, centreId, granteeAccountId: { not: null } },
      select: { id: true, granteeAccountId: true },
    })
    if (!grant?.granteeAccountId) throw notLive()
    return { grantId: grant.id, granteeAccountId: grant.granteeAccountId }
  }
}
