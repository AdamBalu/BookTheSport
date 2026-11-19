import { Injectable } from '@nestjs/common'

import { Language } from '../../../../generated/prisma'
import { normalizeEmail } from '../../../identity/user-account.service'
// The trial's merchant secret is sealed as the admin's gateway form seals one, until A8's trial_simulator needs none.
import { GatewaySecretCipher } from '../../../payments/gateway-account/gateway-secret.cipher'
import { TenantDb } from '../../../tenancy/tenant-db.service'
import { insertBookings } from './sample-bookings'
import { writeSampleCentre } from './sample-centre'
import { seedDeskProfile } from './sample-customers'
import { centreIds, uuidV5 } from './sample-ids'
import { Context } from './sample-sales'
import { SampleTx } from './sample-tx'
import { ownerProfileId, trialSample } from './trial-sample'

/** One transaction for the whole sample (design §1.2, item 5): measured well under it, so a slow box still finishes. */
const WRITE_TIMEOUT_MS = 60_000

/**
 * The local simulator's second merchant (`FAKE_COMGATE_ACCOUNTS`, as the demo seed's centres): nothing real has it.
 * A8: trial_simulator replaces this account with the in-process test gateway.
 */
const TRIAL_MERCHANT = { merchantId: 'fake-merchant-2', secret: 'fake-secret-2-not-real' } as const

/** The trial admin's self person when their account carries no name. */
const OWNER_NAME: Readonly<Record<Language, { firstName: string; lastName: string }>> = {
  [Language.cs]: { firstName: 'Správce', lastName: 'centra' },
  [Language.en]: { firstName: 'Centre', lastName: 'admin' },
}

/**
 * Writes the trial's sample centre (self-service trial design §1.2, steps 2–5) into a centre `CentreFactory` created and
 * whose owner already holds the `centre_admin` membership: the owner's own customer profile, the desk customers and
 * `trialSample`, with bookings from three days back to four ahead of the centre-local today at `now`. One
 * `TenantDb.run` as `bts_app`, row level security on; a fresh centre has nothing to clear, so it only inserts.
 */
@Injectable()
export class TrialSampleWriter {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly cipher: GatewaySecretCipher,
  ) {}

  async write(centreId: string, ownerAccountId: string, now: Date): Promise<void> {
    const id = centreIds(centreId)
    const sample = trialSample(centreId, id)
    await this.tenantDb.run(
      centreId,
      async (tx) => {
        const reception = await this.ownerAtDesk(tx, centreId, ownerAccountId)
        await this.writeOwnerProfile(tx, centreId, ownerAccountId, ownerProfileId(id))
        for (const profile of sample.deskProfiles) await seedDeskProfile(tx, centreId, profile)
        await writeSampleCentre(tx, centreId, sample, {
          now,
          reception,
          priceRowIds: (priceListId, index) => uuidV5(priceListId, `row:${String(index)}`),
          merchant: TRIAL_MERCHANT,
          seal: (owner, secret) => this.cipher.encrypt(owner, secret),
          writeBookings: (all) => insertBookings(tx, centreId, all),
        })
      },
      { timeout: WRITE_TIMEOUT_MS },
    )
  }

  /** The owner's membership books the sample's desk bookings and sales, as the centre's reception would. */
  private async ownerAtDesk(tx: SampleTx, centreId: string, accountId: string): Promise<Context['reception']> {
    const { id: staffId } = await tx.staffMember.findFirstOrThrow({
      where: { centreId, userAccountId: accountId, deactivatedAt: null },
      select: { id: true },
    })
    return { staffId, accountId }
  }

  /** As `MeService` creates one on a first visit: the account's e-mail, the centre's language and a self person. */
  private async writeOwnerProfile(tx: SampleTx, centreId: string, accountId: string, profileId: string): Promise<void> {
    const account = await tx.userAccount.findUniqueOrThrow({
      where: { id: accountId },
      select: { email: true, firstName: true, lastName: true },
    })
    const { defaultLanguage } = await tx.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: { defaultLanguage: true },
    })
    await tx.customerProfile.create({
      data: {
        id: profileId,
        centreId,
        userAccountId: accountId,
        emailNormalized: normalizeEmail(account.email),
        language: defaultLanguage,
        updatedBy: accountId,
      },
    })
    const fallback = OWNER_NAME[defaultLanguage]
    await tx.person.create({
      data: {
        centreId,
        customerProfileId: profileId,
        firstName: account.firstName ?? fallback.firstName,
        lastName: account.lastName ?? fallback.lastName,
        updatedBy: accountId,
      },
    })
  }
}
