import { HttpStatus, Inject, Injectable, StreamableFile } from '@nestjs/common'

import { AuditService } from '../../audit/audit.service'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayExport } from '../../auth/authorization/staff-permissions'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { ANONYMISED_NAME } from '../config'
import { PERSONAL_DATA_STEPS, PersonalDataStep, TenantTx } from '../personal-data.port'

/** The file's version: a reader of the copy, and the spec that pins it, go by this. */
const FORMAT = 'bookthesport.personal-data/1'
const JSON_TYPE = 'application/json'

/** The login's part of the copy: from the token and the mirror, so Keycloak being down never fails an export. */
interface AccountSection {
  email: string
  firstName: string
  lastName: string
  emailVerified: boolean
  createdAt: Date
}

/** What the database step read, before the bytes. */
interface ReadCopy {
  profileId: string
  centre: { name: string; slug: string }
  sections: Record<string, unknown[]>
  files: { id: string; storageKey: string }[]
}

/** Every section, in the file's order, present even when empty; a later card's step adds its own after them. */
const emptySections = (): Record<string, unknown[]> => ({
  profiles: [],
  people: [],
  consents: [],
  groupMemberships: [],
  notes: [],
  bookings: [],
  orders: [],
  attendance: [],
  benefitCards: [],
  watches: [],
  notifications: [],
  documents: [],
  accessLog: [],
})

/**
 * GDPR-1, XC-16 (customer-data-gdpr design §2.5, §5.3): the copy as a direct download, one centre per file, with no job,
 * no stored file and no link, so there is no second copy to retain or erase. `@ManualTenantTransaction()`: the rows in
 * one step under the profile's shared lock, the bytes outside any transaction, then the log in a second step, and only
 * then the answer: no copy leaves without its log.
 */
@Injectable()
export class PersonalDataExportService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly profileLock: CustomerProfileLock,
    @Inject(PERSONAL_DATA_STEPS) private readonly steps: readonly PersonalDataStep[],
    private readonly documents: DocumentBytes,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly audit: AuditService,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly logger: CustomLogger,
  ) {}

  /** The caller's own copy. No profile here → 404, also for a staff member who has none. */
  async exportOwn(user: AuthenticatedUser): Promise<StreamableFile> {
    const centre = this.centre()
    const { read, account } = await this.tenantDb.run(centre.id, async (tx) => {
      const mirror = await tx.userAccount.findUnique({
        where: { keycloakSubject: user.id },
        select: { id: true, createdAt: true },
      })
      const profile = mirror
        ? await tx.customerProfile.findFirst({
            where: { userAccountId: mirror.id, ...LIVE_PROFILE },
            select: { id: true },
          })
        : null
      if (!mirror || !profile) {
        throw new AppException(
          HttpStatus.NOT_FOUND,
          ErrorCodeEnum.PROFILE_NOT_FOUND,
          'You have no profile at this centre yet.',
        )
      }
      const section: AccountSection = {
        email: user.email,
        firstName: user.firstname,
        lastName: user.lastname,
        emailVerified: user.emailVerified,
        createdAt: mirror.createdAt,
      }
      return { read: await this.read(tx, profile.id), account: section }
    })
    const file = await this.buildFile(read, account)
    await this.tenantDb.run(centre.id, (tx) => this.dataAccess.recordExport(tx, [read.profileId], 'self'))
    return file
  }

  /** A customer's copy for the desk, the only way a walk-in gets one. `account` is null: the login is not the centre's. */
  async exportForStaff(customerId: string): Promise<StreamableFile> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A staff export needs a staff actor (Access.staff).')
    assertMayExport(staff)
    const centre = this.centre()
    const read = await this.tenantDb.run(centre.id, (tx) => this.read(tx, customerId))
    const file = await this.buildFile(read, null)
    await this.tenantDb.run(centre.id, async (tx) => {
      await this.dataAccess.recordExport(tx, [read.profileId], 'staff')
      await this.audit.record(tx, {
        entityType: 'CustomerExport',
        entityId: read.profileId,
        oldValues: null,
        newValues: { format: 'json', groupId: null, rowCount: 1 },
      })
    })
    return file
  }

  /**
   * The rows of every step, under the shared lock: a merge or an erasure waits for the read, or came first. A gone or
   * foreign id → 404; merged or anonymised → 409 (`share`).
   */
  private async read(tx: TenantTx, profileId: string): Promise<ReadCopy> {
    const centre = this.centre()
    const { userAccountId } = await this.profileLock.share(tx, profileId)
    const profileIds = [profileId, ...(await mergedProfileIds(tx, profileId))]
    const people = await tx.person.findMany({
      where: { customerProfileId: { in: profileIds } },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const { name, slug, defaultLanguage, timezone } = await tx.centre.findUniqueOrThrow({
      where: { id: centre.id },
      select: { name: true, slug: true, defaultLanguage: true, timezone: true },
    })
    const input = {
      profileIds,
      personIds: people.map((person) => person.id),
      accountId: userAccountId,
      label: ANONYMISED_NAME[defaultLanguage],
      language: defaultLanguage,
      timezone,
      now: new Date(),
    }
    const sections = emptySections()
    for (const step of this.steps) Object.assign(sections, await step.export(tx, input))
    const files = await tx.document.findMany({
      where: { subjectProfileId: { in: profileIds } },
      select: { id: true, storageKey: true },
    })
    return { profileId, centre: { name, slug }, sections, files }
  }

  /** Reads the bytes (no transaction open) and renders the file. */
  private async buildFile(read: ReadCopy, account: AccountSection | null): Promise<StreamableFile> {
    const contents = new Map<string, string | null>()
    for (const { id, storageKey } of read.files) contents.set(id, await this.base64(id, storageKey))
    const documents = (read.sections.documents as { id: string }[]).map((document) => ({
      ...document,
      contentBase64: contents.get(document.id) ?? null,
    }))
    const body = {
      format: FORMAT,
      generatedAt: new Date(),
      centre: read.centre,
      account,
      ...read.sections,
      documents,
    }
    return new StreamableFile(Buffer.from(JSON.stringify(body), 'utf8'), {
      type: JSON_TYPE,
      disposition: `attachment; filename="bookthesport-data-${read.centre.slug}.json"`,
    })
  }

  /** A file missing from the store must not cost the person the rest of their copy: its row still says what it was. */
  private async base64(documentId: string, storageKey: string): Promise<string | null> {
    try {
      return (await this.documents.read(storageKey)).toString('base64')
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        {
          message: 'A document of a personal-data export could not be read.',
          code: 'EXPORT_FILE_UNREADABLE',
          documentId,
        },
        err,
      )
      return null
    }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A personal-data export ran without a resolved centre.')
    return centre
  }
}
