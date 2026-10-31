import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows, localYearOf } from '../../src/sales/billing/default-number-series'
import { CENTRE_IDS } from './centres.seed'

/** Every seeded centre has its three default series when missing, as a new centre gets them on creation. */
export async function seedDefaultNumberSeries(client: ExtendedPrismaClient): Promise<void> {
  for (const centreId of Object.values(CENTRE_IDS)) {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
      await tx.numberSeries.createMany({
        data: defaultNumberSeriesRows(centreId, localYearOf(new Date(), timezone)),
        skipDuplicates: true,
      })
    })
  }
}
