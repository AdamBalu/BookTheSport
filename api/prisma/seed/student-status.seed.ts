import { GroupMembershipSource } from '../../generated/prisma'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { desk, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS } from './centres.seed'
import { inCentre } from './customers.seed'
import { TEST_IDENTITIES } from './identities.seed'
import { STUDENT_STATUS_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'
import { resetDeskProfiles } from './reception.seed'

const LUCIE = desk(STUDENT_STATUS_IDS.lucieKralova, 'Lucie Králová', '+420604500301', 'lucie.kralova@example.com')
const VERIFIED_DAYS_AGO = 200
const EXPIRES_IN_DAYS = 14

/**
 * STU-2: Lucie Králová's Studenti status at jih ends 14 days from the run's centre-local today, verified by
 * test-reception, so `student-status-expiry` has a reminder due. Every run writes that state again; later rows (a QE
 * re-verification) are revoked so the seeded one fits the overlap exclusion.
 */
export async function seedStudentStatus(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  const centreId = CENTRE_IDS.jih
  await inCentre(client, centreId, async (tx) => {
    await seedDeskProfile(tx, centreId, LUCIE)
    await resetDeskProfiles(tx, [LUCIE.id])
    const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
    const { id: grantedByStaffId } = await tx.staffMember.findFirstOrThrow({
      where: { centreId, userAccount: { keycloakSubject: TEST_IDENTITIES['test-reception'].subject } },
      select: { id: true },
    })
    const today = todayIn(timezone, now)
    const where = { customerProfileId: LUCIE.id, groupId: PRICING_IDS.groups.studenti }
    const [seeded, ...later] = await tx.customerGroupMembership.findMany({
      where,
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    await tx.customerGroupMembership.updateMany({
      where: { id: { in: later.map((m) => m.id) }, revokedAt: null },
      data: { revokedAt: now },
    })
    const values = {
      source: GroupMembershipSource.desk_verified,
      validFrom: fromLocalDate(addDays(today, -VERIFIED_DAYS_AGO)),
      validUntil: fromLocalDate(addDays(today, EXPIRES_IN_DAYS)),
      revokedAt: null,
      grantedByStaffId,
      deletedAt: null,
    }
    if (seeded) await tx.customerGroupMembership.update({ where: { id: seeded.id }, data: values })
    else await tx.customerGroupMembership.create({ data: { centreId, ...where, ...values } })
  })
}
