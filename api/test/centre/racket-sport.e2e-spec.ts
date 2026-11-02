import { INestApplication } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { SportPreset } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { SPORT_PRESETS } from '../../src/catalogue/presets/sport-presets'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { seedAll } from '../payments/seed-all'
import { centreUrl, inCentre, OwnerTx, setCentreModules } from '../utils/centre.utils'
import { bookingSpecApp } from '../utils/my-bookings.utils'

const ACT = CATALOGUE_IDS.activities
const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const VYCHOD = CENTRE_IDS.vychod
const LANE = 'ca7a0000-0000-4000-8000-000000020201'
const NOW = new Date('2026-11-02T10:00:00.000Z')
const RACKET_AT_JIH = [ACT.squash, ACT.badminton, ACT.padel, ACT.tenis]
const SEVER_COURTS = ['ca7a0000-0000-4000-8000-000000020101', 'ca7a0000-0000-4000-8000-000000020102']

describe('the racket sport on the centre context', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    const spec = await bookingSpecApp()
    app = spec.app
    db = spec.db
  })

  afterAll(async () => {
    await app.close()
  })

  const racketSportOf = async (slug: string): Promise<boolean> => {
    const res = await request(app.getHttpServer())
      .get(centreUrl(slug, `/${CENTRE_CONTEXT_TAG}`))
      .expect(200)
    return (res.body as { offers: { racketSport: boolean } }).offers.racketSport
  }

  const inScriptOf = async (slug: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .get(centreUrl(slug, `/${CENTRE_CONTEXT_SCRIPT_PATH}`))
      .expect(200)
    return /"racketSport":(?:true|false)/.exec(res.text)?.[0] ?? 'absent'
  }

  const atVychod = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, VYCHOD, fn)

  /** A sport of its own at Východ, on a lane when asked; removed again by the next `beforeEach`. */
  const addAtVychod = (
    values: { sportPreset?: SportPreset; customRacket?: boolean },
    onLane: boolean,
  ): Promise<unknown> =>
    atVychod(async (tx) => {
      const activity = await tx.activity.create({
        data: {
          centreId: VYCHOD,
          name: 'Přidaný sport',
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 60,
          offeredMinutes: [60],
          horizonDays: 14,
          sortOrder: 9,
          ...values,
        },
      })
      if (onLane)
        await tx.resourceActivity.create({ data: { centreId: VYCHOD, resourceId: LANE, activityId: activity.id } })
    })

  const SEEDED_AT_VYCHOD = [ACT.vychodBowling, ACT.vychodMinigolf]

  beforeEach(async () => {
    await atVychod(async (tx) => {
      await tx.resourceActivity.deleteMany({ where: { centreId: VYCHOD, activityId: { notIn: SEEDED_AT_VYCHOD } } })
      await tx.activity.deleteMany({ where: { centreId: VYCHOD, id: { notIn: SEEDED_AT_VYCHOD } } })
    })
    await inCentre(db, JIH, (tx) =>
      tx.activity.updateMany({ where: { id: { in: RACKET_AT_JIH } }, data: { archivedAt: null, bookable: true } }),
    )
    await inCentre(db, SEVER, async (tx) => {
      await tx.$executeRaw`UPDATE catalogue_resource SET archived_at = NULL, deleted_at = NULL WHERE centre_id = ${SEVER}::uuid`
    })
  })

  it('is true where a racket sport can be booked and false elsewhere, on both boot answers', async () => {
    const answers = await Promise.all(
      ['jih', 'sever', 'vychod', 'skript'].map(async (slug) => [
        slug,
        await racketSportOf(slug),
        await inScriptOf(slug),
      ]),
    )
    expect(answers).toEqual([
      ['jih', true, '"racketSport":true'],
      ['sever', true, '"racketSport":true'],
      ['vychod', false, '"racketSport":false'],
      ['skript', false, '"racketSport":false'],
    ])
  })

  it.each(Object.values(SportPreset))('follows the flag of the preset %s on a live court', async (preset) => {
    await addAtVychod({ sportPreset: preset }, true)
    await expect(racketSportOf('vychod')).resolves.toBe(SPORT_PRESETS[preset].racket)
  })

  it('counts a custom sport on a live court only when the admin marked it as a racket sport', async () => {
    await addAtVychod({}, true)
    await expect(racketSportOf('vychod')).resolves.toBe(false)
    await atVychod((tx) => tx.activity.updateMany({ where: { name: 'Přidaný sport' }, data: { customRacket: true } }))
    await expect(racketSportOf('vychod')).resolves.toBe(true)
  })

  it('does not count a racket sport with no court', async () => {
    await addAtVychod({ sportPreset: SportPreset.tennis }, false)
    await expect(racketSportOf('vychod')).resolves.toBe(false)
  })

  it('turns false when the last racket sport is archived, and back when one is restored', async () => {
    const archiveExcept = (kept: string[]) =>
      inCentre(db, JIH, (tx) =>
        tx.activity.updateMany({
          where: { id: { in: RACKET_AT_JIH.filter((id) => !kept.includes(id)) } },
          data: { archivedAt: NOW },
        }),
      )
    await archiveExcept([ACT.padel])
    await expect(racketSportOf('jih')).resolves.toBe(true)
    await archiveExcept([])
    await expect(racketSportOf('jih')).resolves.toBe(false)
    await inCentre(db, JIH, (tx) => tx.activity.update({ where: { id: ACT.squash }, data: { archivedAt: null } }))
    await expect(racketSportOf('jih')).resolves.toBe(true)
  })

  it('turns false when every racket sport is switched to not booked, and back', async () => {
    const setBookable = (bookable: boolean) =>
      inCentre(db, JIH, (tx) => tx.activity.updateMany({ where: { id: { in: RACKET_AT_JIH } }, data: { bookable } }))
    await setBookable(false)
    await expect(racketSportOf('jih')).resolves.toBe(false)
    await setBookable(true)
    await expect(racketSportOf('jih')).resolves.toBe(true)
  })

  it('turns false when the last court is archived, and back when it is restored', async () => {
    const archive = (ids: string[], archivedAt: Date | null) =>
      inCentre(db, SEVER, (tx) => tx.resource.updateMany({ where: { id: { in: ids } }, data: { archivedAt } }))
    await archive(SEVER_COURTS.slice(0, 1), NOW)
    await expect(racketSportOf('sever')).resolves.toBe(true)
    await archive(SEVER_COURTS, NOW)
    await expect(racketSportOf('sever')).resolves.toBe(false)
    await archive(SEVER_COURTS.slice(1), null)
    await expect(racketSportOf('sever')).resolves.toBe(true)
  })

  it('does not count soft-deleted courts or a soft-deleted sport', async () => {
    await inCentre(db, SEVER, async (tx) => {
      await tx.$executeRaw`UPDATE catalogue_resource SET deleted_at = now() WHERE centre_id = ${SEVER}::uuid`
    })
    await expect(racketSportOf('sever')).resolves.toBe(false)
    await inCentre(db, SEVER, async (tx) => {
      await tx.$executeRaw`UPDATE catalogue_resource SET deleted_at = NULL WHERE centre_id = ${SEVER}::uuid`
      await tx.$executeRaw`UPDATE catalogue_activity SET deleted_at = now() WHERE centre_id = ${SEVER}::uuid`
    })
    await expect(racketSportOf('sever')).resolves.toBe(false)
    await inCentre(db, SEVER, async (tx) => {
      await tx.$executeRaw`UPDATE catalogue_activity SET deleted_at = NULL WHERE centre_id = ${SEVER}::uuid`
    })
    await expect(racketSportOf('sever')).resolves.toBe(true)
  })

  it('turns false with Rezervace off and back when it is on again, on both boot answers', async () => {
    // Benefit cards need Rezervace (rule 2), so they go first.
    const setReservations = (on: boolean) =>
      setCentreModules(app, db, JIH, { moduleReservations: on, moduleBenefitCards: on })
    await setReservations(false)
    await expect(racketSportOf('jih')).resolves.toBe(false)
    await expect(inScriptOf('jih')).resolves.toBe('"racketSport":false')
    await setReservations(true)
    await expect(racketSportOf('jih')).resolves.toBe(true)
    await expect(inScriptOf('jih')).resolves.toBe('"racketSport":true')
  })

  it('stays one statement on every page load', () => {
    const source = readFileSync(join(__dirname, '../../src/centre/centre-context.service.ts'), 'utf8')
    const offersOf = source.slice(source.indexOf('private async offersOf'))
    expect(offersOf.match(/\$queryRaw/g)).toHaveLength(1)
    expect(offersOf.match(/\.txHost\./g)).toHaveLength(1)
    expect(offersOf).toContain('AS "racketSport"')
  })

  describe('the seed', () => {
    /** Every seeded sport and court of the catalogue, without `updated_at`, which a re-run bumps. */
    const catalogueOf = (centreId: string) =>
      inCentre(db, centreId, async (tx) => ({
        activities: await tx.activity.findMany({
          where: { centreId },
          orderBy: { id: 'asc' },
          omit: { updatedAt: true },
        }),
        resources: await tx.resource.findMany({
          where: { centreId },
          orderBy: { id: 'asc' },
          omit: { updatedAt: true },
        }),
      }))

    const presetsOf = async (centreId: string) => {
      const { activities } = await catalogueOf(centreId)
      return activities.map(({ name, sportPreset, customRacket, bookable }) => ({
        name,
        sportPreset,
        customRacket,
        bookable,
      }))
    }

    it('puts every sport on its preset, with a custom one and a named surface at Východ, and a re-run changes nothing', async () => {
      await seedAll(db)
      const sport = (name: string, sportPreset: SportPreset | null, bookable = true) => ({
        name,
        sportPreset,
        customRacket: false,
        bookable,
      })
      expect(await presetsOf(JIH)).toEqual(
        expect.arrayContaining([
          sport('Squash', SportPreset.squash),
          sport('Badminton', SportPreset.badminton),
          sport('Padel', SportPreset.padel),
          sport('Tenis', SportPreset.tennis),
          sport('Beach volejbal', SportPreset.beach_volleyball),
          sport('Nohejbal', SportPreset.nohejbal),
          sport('Sauna', SportPreset.sauna, false),
        ]),
      )
      expect(await presetsOf(SEVER)).toEqual([sport('Tennis', SportPreset.tennis)])
      expect(await presetsOf(VYCHOD)).toEqual([sport('Bowling', SportPreset.bowling), sport('Minigolf', null)])

      const vychod = await catalogueOf(VYCHOD)
      expect(
        vychod.resources.map(({ name, surface, surfaceName, indoor }) => [name, surface, surfaceName, indoor]),
      ).toEqual([
        ['Dráha 1', 'other', 'Syntetická dráha', true],
        ['Dráha 2', 'other', 'Syntetická dráha', true],
        ['Dráha 3', 'other', 'Syntetická dráha', true],
        ['Dráha 4', 'other', 'Syntetická dráha', true],
        ['Hřiště', null, null, false],
      ])

      const before = [await catalogueOf(JIH), await catalogueOf(SEVER), vychod]
      await seedAll(db)
      expect([await catalogueOf(JIH), await catalogueOf(SEVER), await catalogueOf(VYCHOD)]).toEqual(before)
    }, 600_000)
  })
})
