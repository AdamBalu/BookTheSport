import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ConsentKind, ConsentSource } from '../../generated/prisma'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The append-only consent log (GDPR-3, ERD Choice 17): records are added, never changed. */
@Injectable()
export class ConsentService {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>) {}

  /**
   * Onboarding: terms and privacy granted under the centre's terms version; marketing granted when given, and recorded
   * as withdrawn when declined over a granted one (a claimed desk profile may carry the desk's consent).
   */
  async recordSignUp(
    profile: { centreId: string; customerProfileId: string },
    termsVersion: number,
    marketing: boolean,
  ): Promise<void> {
    const withdraw = !marketing && (await this.isMarketingGranted(profile.customerProfileId))
    const records: { kind: ConsentKind; granted: boolean }[] = [
      { kind: ConsentKind.terms, granted: true },
      { kind: ConsentKind.privacy, granted: true },
      ...(marketing || withdraw ? [{ kind: ConsentKind.marketing, granted: marketing }] : []),
    ]
    const givenAt = new Date()
    await this.txHost.tx.consentRecord.createMany({
      data: records.map((record) => ({ ...profile, ...record, source: ConsentSource.sign_up, termsVersion, givenAt })),
    })
  }

  /** The current marketing consent: the latest record, false when there is none. */
  async isMarketingGranted(customerProfileId: string): Promise<boolean> {
    const latest = await this.txHost.tx.consentRecord.findFirst({
      where: { customerProfileId, kind: ConsentKind.marketing },
      orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
      select: { granted: true },
    })
    return latest?.granted ?? false
  }

  /** The terms version of the latest granted terms consent; null when there is none. */
  async latestTermsVersion(customerProfileId: string): Promise<number | null> {
    const latest = await this.txHost.tx.consentRecord.findFirst({
      where: { customerProfileId, kind: ConsentKind.terms, granted: true },
      orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
      select: { termsVersion: true },
    })
    return latest?.termsVersion ?? null
  }

  /** The centre's terms version when the customer has yet to accept it; null when there are none to accept. */
  async termsToAccept(customerProfileId: string): Promise<number | null> {
    const site = await this.txHost.tx.centreSite.findFirst({ select: { termsVersion: true } })
    if (!site) return null
    const accepted = await this.latestTermsVersion(customerProfileId)
    return accepted !== null && accepted >= site.termsVersion ? null : site.termsVersion
  }

  /** A newer terms version must be accepted at checkout (409 TERMS_CONSENT_REQUIRED) and is then recorded. */
  async acceptTerms(
    profile: { centreId: string; customerProfileId: string },
    acceptTermsVersion: number | null,
  ): Promise<void> {
    const version = await this.termsToAccept(profile.customerProfileId)
    if (version === null) return
    if (acceptTermsVersion !== version)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.TERMS_CONSENT_REQUIRED,
        'The centre has new terms to accept first.',
        [String(version)],
      )
    await this.recordTerms(profile, version, ConsentSource.checkout)
  }

  /** A re-consent to a bumped terms version (customer-booking §5.2: at checkout). */
  async recordTerms(
    profile: { centreId: string; customerProfileId: string },
    termsVersion: number,
    source: ConsentSource,
  ): Promise<void> {
    await this.txHost.tx.consentRecord.create({
      data: { ...profile, kind: ConsentKind.terms, granted: true, source, termsVersion, givenAt: new Date() },
    })
  }

  /** Appends a marketing record from the account settings only when the value changes. */
  async setMarketing(profile: { centreId: string; customerProfileId: string }, granted: boolean): Promise<void> {
    if ((await this.isMarketingGranted(profile.customerProfileId)) === granted) return
    await this.txHost.tx.consentRecord.create({
      data: {
        ...profile,
        kind: ConsentKind.marketing,
        granted,
        source: ConsentSource.account_settings,
        givenAt: new Date(),
      },
    })
  }
}
