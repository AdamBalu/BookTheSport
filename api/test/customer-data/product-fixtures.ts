import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { OwnerTx } from '../utils/centre.utils'
import { JIH } from '../utils/my-bookings.utils'

interface ProductRowsInput {
  profileId: string
  /** A merged duplicate: it bought and tried too, and the erasure reaches it through the survivor. */
  duplicateId: string
  orderId: string
  staffId: string
  /** What the erasure must remove with the attempts. */
  attemptIpHash: string
}

const FROM = new Date('2026-01-01T00:00:00.000Z')
const UNTIL = new Date('2026-12-31T00:00:00.000Z')

/**
 * A row in every table of a person's products: a pass with an allowance and a use, a membership with its group row, a
 * voucher and a failed code attempt each for the profile and its duplicate, a code's redemption. No ledger account, so
 * settled, debt and credit figures read as without it.
 */
export async function productRows(tx: OwnerTx, input: ProductRowsInput): Promise<{ voucherIds: string[] }> {
  const { profileId, duplicateId, orderId, staffId, attemptIpHash } = input
  const base = { centreId: JIH, updatedBy: 'seed', priceMinor: 100_000 }
  const passProduct = await tx.product.create({
    data: { ...base, kind: 'pass', name: 'Permanentka 5', vatRateBp: 2100, validityMonths: 6 },
  })
  const pass = await tx.pass.create({
    data: { centreId: JIH, productId: passProduct.id, holderProfileId: profileId, validFrom: FROM, validUntil: UNTIL },
  })
  const allowance = await tx.passAllowance.create({
    data: {
      centreId: JIH,
      passId: pass.id,
      activityId: CATALOGUE_IDS.activities.squash,
      usesGranted: 5,
      minutesPerUse: 60,
      valuePerUseMinor: 0,
    },
  })
  await tx.passUse.create({
    data: {
      centreId: JIH,
      allowanceId: allowance.id,
      actorKind: 'staff',
      actorStaffId: staffId,
      kind: 'desk_visit',
      delta: -1,
    },
  })
  const group = await tx.customerGroup.create({
    data: {
      centreId: JIH,
      name: 'Členové roční',
      sortOrder: 900,
      joinRule: 'membership',
      validityKind: 'permanent',
      updatedBy: 'seed',
    },
  })
  const membershipProduct = await tx.product.create({
    data: {
      ...base,
      kind: 'membership',
      name: 'Členství roční',
      vatRateBp: 2100,
      periodMonths: 12,
      grantsGroupId: group.id,
    },
  })
  const membership = await tx.membership.create({
    data: {
      centreId: JIH,
      productId: membershipProduct.id,
      customerProfileId: profileId,
      startsOn: FROM,
      endsOn: UNTIL,
    },
  })
  await tx.customerGroupMembership.create({
    data: {
      centreId: JIH,
      groupId: group.id,
      customerProfileId: profileId,
      source: 'membership',
      validFrom: FROM,
      membershipId: membership.id,
    },
  })
  const voucherProduct = await tx.product.create({
    data: {
      ...base,
      kind: 'gift_voucher',
      name: 'Poukaz 1 000 Kč',
      vatRateBp: 0,
      voucherValueMinor: base.priceMinor,
    },
  })
  const voucherIds: string[] = []
  for (const purchaserProfileId of [profileId, duplicateId]) {
    const voucher = await tx.giftVoucher.create({
      data: {
        centreId: JIH,
        productId: voucherProduct.id,
        purchaserProfileId,
        faceValueMinor: base.priceMinor,
        currency: 'CZK',
      },
    })
    voucherIds.push(voucher.id)
    await tx.codeAttempt.create({
      data: { centreId: JIH, customerProfileId: purchaserProfileId, ipHash: attemptIpHash },
    })
  }
  const rule = await tx.discountRule.create({
    data: { centreId: JIH, kind: 'percent', value: 1000, updatedBy: 'seed' },
  })
  const code = await tx.discountCode.create({
    data: { centreId: JIH, discountRuleId: rule.id, code: 'SLEVA-DESET', updatedBy: 'seed' },
  })
  await tx.discountCodeRedemption.create({
    data: { centreId: JIH, discountCodeId: code.id, orderId, customerProfileId: profileId },
  })
  return { voucherIds }
}
