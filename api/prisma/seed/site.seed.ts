import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

import { DEFAULT_DOCUMENT_STORE_DIR } from '../../src/config/schema'
import { ImageDocumentKind, ImagePipeline } from '../../src/documents/image-pipeline'
import { publicImageRow } from '../../src/documents/public-image-row'
import { FilesystemDocumentStore } from '../../src/documents/store/filesystem.driver'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS } from './centres.seed'

const ASSETS_DIR = join(__dirname, 'assets')

/** Fixed ids, so the seed is idempotent and tests and the runtime evidence can address the files directly. */
export const SITE_DOCUMENT_IDS = {
  jihLogo: 'd0c00000-0000-4000-8000-000000000001',
  jihPhotos: [
    'd0c00000-0000-4000-8000-000000000011',
    'd0c00000-0000-4000-8000-000000000012',
    'd0c00000-0000-4000-8000-000000000013',
  ],
} as const

/** Terms version 1 carries the seeded text (design §5): its date is fixed, so a second run writes the same values. */
const TERMS_UPDATED_AT = new Date('2026-10-01T08:00:00.000Z')

interface SeededImage {
  id: string
  /** An SVG in `assets/`: a logo goes through the pipeline as SVG, a photo is rasterised to PNG first. */
  asset: string
}

interface SiteDetails {
  tagline: string | null
  description: string | null
  addressStreet: string | null
  addressPostalCode: string | null
  addressCity: string | null
  addressNote: string | null
  latitude: number | null
  longitude: number | null
  contactPhoneE164: string | null
  contactEmail: string | null
  termsText: string | null
  rulesText: string | null
  privacyText: string | null
}

interface SiteSeed {
  centreId: string
  fontPairKey: string
  logo: SeededImage | null
  photos: readonly SeededImage[]
  details: SiteDetails
}

const NO_DETAILS: SiteDetails = {
  tagline: null,
  description: null,
  addressStreet: null,
  addressPostalCode: null,
  addressCity: null,
  addressNote: null,
  latitude: null,
  longitude: null,
  contactPhoneE164: null,
  contactEmail: null,
  termsText: null,
  rulesText: null,
  privacyText: null,
}

const JIH_TERMS = [
  '1. Rezervace\nRezervace je platná po zaplacení. Nezaplacená rezervace se po 15 minutách uvolní.',
  '2. Storno\nZrušení více než 24 hodin předem je zdarma. Později účtujeme storno poplatek podle ceníku.',
  '3. Platby\nPlatit můžete kartou, kreditem, permanentkou nebo benefitní kartou.',
].join('\n\n')

const JIH_RULES = [
  'Vstup na kurty je povolen pouze ve sportovní obuvi se světlou podrážkou.',
  'Kurt prosím uvolněte včas pro další hráče. Vybavení z půjčovny vracejte na recepci.',
].join('\n\n')

const JIH_PRIVACY = [
  'Osobní údaje zpracováváme pouze pro správu rezervací, plateb a vašeho účtu.',
  'Na své údaje se můžete kdykoli zeptat na recepci nebo e-mailem.',
].join('\n\n')

/**
 * Design §8 Seed: jih full, sever sparse (empty states), skript with a hostile tagline (XC-19), zapad sparse and
 * suspended (platform-administration design §8).
 */
const SITES: readonly SiteSeed[] = [
  {
    centreId: CENTRE_IDS.jih,
    fontPairKey: 'manrope',
    logo: { id: SITE_DOCUMENT_IDS.jihLogo, asset: 'jih-logo.svg' },
    photos: SITE_DOCUMENT_IDS.jihPhotos.map((id, index) => ({ id, asset: `jih-photo-${String(index + 1)}.svg` })),
    details: {
      tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
      description:
        'Osm kurtů pod jednou střechou, půjčovna vybavení a kavárna. Rezervujte si kurt online a zaplaťte rovnou v telefonu.',
      addressStreet: 'Jižní 1234/5',
      addressPostalCode: '639 00',
      addressCity: 'Brno',
      addressNote: 'parkování zdarma',
      latitude: 49.1659,
      longitude: 16.6036,
      contactPhoneE164: '+420500100200',
      contactEmail: 'recepce@sportcentrum-jih.cz',
      termsText: JIH_TERMS,
      rulesText: JIH_RULES,
      privacyText: JIH_PRIVACY,
    },
  },
  {
    centreId: CENTRE_IDS.sever,
    fontPairKey: 'outfit_inter',
    logo: null,
    photos: [],
    details: {
      ...NO_DETAILS,
      addressStreet: 'Severná 8',
      addressPostalCode: '811 01',
      addressCity: 'Bratislava',
      contactPhoneE164: '+421220900100',
    },
  },
  {
    centreId: CENTRE_IDS.skript,
    fontPairKey: 'manrope',
    logo: null,
    photos: [],
    details: { ...NO_DETAILS, tagline: '</script><img src=x onerror=alert(1)>' },
  },
  {
    centreId: CENTRE_IDS.zapad,
    fontPairKey: 'manrope',
    logo: null,
    photos: [],
    details: {
      ...NO_DETAILS,
      addressStreet: 'Západní 12',
      addressPostalCode: '635 00',
      addressCity: 'Brno',
      contactPhoneE164: '+420500300400',
    },
  },
]

const readAsset = (asset: string): Buffer => readFileSync(join(ASSETS_DIR, asset))

/** The bytes as an upload would bring them: the logo SVG as-is, a photo as a PNG rendered from its SVG source. */
async function uploadBytesOf(kind: ImageDocumentKind, asset: string): Promise<Buffer> {
  const source = readAsset(asset)
  return kind === 'centre_logo' ? source : sharp(source).png().toBuffer()
}

type DocumentRow = ReturnType<typeof publicImageRow>

/** Writes the image through the same pipeline and store driver as an upload; answers its Document row. */
async function storeImage(
  centreId: string,
  kind: ImageDocumentKind,
  image: SeededImage,
  deps: { pipeline: ImagePipeline; store: FilesystemDocumentStore },
): Promise<DocumentRow> {
  const processed = await deps.pipeline.process(kind, await uploadBytesOf(kind, image.asset))
  const row = publicImageRow(centreId, image.id, kind, processed)
  await deps.store.put(row.storageKey, processed.bytes)
  return row
}

/**
 * Idempotent centre look and public details (design §8 Seed). Runs as the schema owner after seedCentres; tenant rows
 * are written with `app.centre_id` set (FORCE row level security, ADR-0010). Photos not in the seed are unlinked; the
 * map image is left to the details save (A3), which renders it from the map point.
 */
export async function seedSite(client: ExtendedPrismaClient): Promise<void> {
  const deps = {
    pipeline: new ImagePipeline(),
    store: new FilesystemDocumentStore(process.env.DOCUMENT_STORE_DIR ?? DEFAULT_DOCUMENT_STORE_DIR),
  }
  for (const site of SITES) {
    const { centreId } = site
    // Encoded before the transaction opens; the files are rewritten with the same bytes on every run.
    const logo = site.logo ? await storeImage(centreId, 'centre_logo', site.logo, deps) : null
    const photos: DocumentRow[] = []
    for (const photo of site.photos) photos.push(await storeImage(centreId, 'centre_photo', photo, deps))
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      // Documents are immutable for bts_app; the seed runs as the owner and rewrites its own rows with the same values.
      for (const { id, ...row } of [...(logo ? [logo] : []), ...photos]) {
        await tx.document.upsert({ where: { id }, create: { id, ...row }, update: row })
      }
      await tx.centreSite.update({
        where: { centreId },
        data: {
          ...site.details,
          fontPairKey: site.fontPairKey,
          logoDocumentId: logo?.id ?? null,
          mapDocumentId: null,
          termsVersion: 1,
          termsUpdatedAt: site.details.termsText ? TERMS_UPDATED_AT : null,
          updatedBy: null,
        },
      })
      const photoIds = photos.map((photo) => photo.id)
      await tx.centrePhoto.deleteMany({ where: { centreId, documentId: { notIn: photoIds } } })
      for (const [sortOrder, documentId] of photoIds.entries()) {
        await tx.centrePhoto.upsert({
          where: { centreId_documentId: { centreId, documentId } },
          create: { centreId, documentId, sortOrder },
          update: { sortOrder, updatedBy: null },
        })
      }
    })
  }
}
