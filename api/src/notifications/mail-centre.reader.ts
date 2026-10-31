import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AppConfigService } from '../config/app-config.service'
import { browserFileUrl } from '../files/config'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { BASE_DESIGN } from '../site/look/base-design'
import { DEFAULT_FONT_PAIR } from '../site/look/site-look.enum'
import { centreMailHost, webOriginOf } from '../utils/web-origin.utils'
import { MailCentre } from './notification-source.port'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** The centre as its e-mails show it (design §2.5), read at send time. Built from config and the centre row only. */
@Injectable()
export class MailCentreReader {
  constructor(private readonly config: AppConfigService) {}

  async read(tx: TenantTx, centreId: string): Promise<MailCentre> {
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: {
        id: true,
        slug: true,
        customDomain: true,
        name: true,
        timezone: true,
        currency: true,
        site: {
          select: {
            logoDocumentId: true,
            accentColor: true,
            secondaryColor: true,
            fontPairKey: true,
            contactPhoneE164: true,
            contactEmail: true,
            addressStreet: true,
            addressPostalCode: true,
            addressCity: true,
          },
        },
      },
    })
    const site = centre.site
    const host = centreMailHost(centre, this.config.tenancy.centreBaseDomains, this.config.system.env)
    const origin = webOriginOf(this.config.publicWeb, host)
    const town = [site?.addressPostalCode, site?.addressCity].filter(Boolean).join(' ')
    return {
      id: centre.id,
      slug: centre.slug,
      name: centre.name,
      timezone: centre.timezone,
      currency: centre.currency,
      origin,
      logoUrl: site?.logoDocumentId ? `${origin}${browserFileUrl(site.logoDocumentId)}` : null,
      contact: {
        phone: site?.contactPhoneE164 ?? null,
        email: site?.contactEmail ?? null,
        addressLines: [site?.addressStreet, town].filter((line): line is string => Boolean(line)),
      },
      look: {
        accentColor: site?.accentColor ?? BASE_DESIGN.light.accent,
        secondaryColor: site?.secondaryColor ?? BASE_DESIGN.light.accent,
        fontPairKey: site?.fontPairKey ?? DEFAULT_FONT_PAIR,
      },
    }
  }
}
