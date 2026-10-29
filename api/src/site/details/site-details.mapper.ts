import { Injectable } from '@nestjs/common'

import { CentreSite, Document } from '../../../generated/prisma'
import { ImageMapper } from '../../documents/image.mapper'
import { SiteDetailsDto, UpdateSiteDetailsDto } from './site-details.dto'

/** The public-details columns of `centre_site` (design §5). */
type DetailsColumns = Pick<
  CentreSite,
  | 'tagline'
  | 'description'
  | 'addressStreet'
  | 'addressPostalCode'
  | 'addressCity'
  | 'addressNote'
  | 'latitude'
  | 'longitude'
  | 'contactPhoneE164'
  | 'contactEmail'
  | 'termsText'
  | 'rulesText'
  | 'privacyText'
  | 'termsVersion'
  | 'termsUpdatedAt'
  | 'mapDocumentId'
>

/** What a details save writes: the audited columns plus the actor. */
export type SiteDetailsData = DetailsColumns & { updatedBy: string }

export type SiteDetailsRow = DetailsColumns & {
  mapDocument: Pick<Document, 'id' | 'imageWidth' | 'imageHeight'> | null
}

export interface SiteDetailsExtra {
  /** Already normalised to E.164 (or null). */
  contactPhoneE164: string | null
  /** The map Document after this save. */
  mapDocumentId: string | null
  updatedBy: string
  now: Date
}

/** A single-line field: NFC, line breaks and tabs folded into one space, trimmed, empty → null. */
const singleLine = (value: string | null): string | null => {
  const text = (value ?? '')
    .normalize('NFC')
    .replace(/\s*[\t\r\n]+\s*/g, ' ')
    .trim()
  return text === '' ? null : text
}

/**
 * A multi-line text: NFC (a decomposed "á" equals the composed one), `\r\n` and `\r` → `\n`, trailing whitespace of
 * every line dropped, trimmed, empty → null. So an edit that only changes the encoding of a letter, whitespace or line
 * endings saves the same text (Review Focus 3).
 */
const normaliseText = (value: string | null): string | null => {
  const text = (value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
  return text === '' ? null : text
}

@Injectable()
export class SiteDetailsMapper {
  constructor(private readonly images: ImageMapper) {}

  mapSiteDetailsToDto(site: SiteDetailsRow): SiteDetailsDto {
    return {
      tagline: site.tagline,
      description: site.description,
      addressStreet: site.addressStreet,
      addressPostalCode: site.addressPostalCode,
      addressCity: site.addressCity,
      addressNote: site.addressNote,
      latitude: site.latitude,
      longitude: site.longitude,
      contactPhone: site.contactPhoneE164,
      contactEmail: site.contactEmail,
      termsText: site.termsText,
      rulesText: site.rulesText,
      privacyText: site.privacyText,
      termsVersion: site.termsVersion,
      termsUpdatedAt: site.termsUpdatedAt,
      mapImage: site.mapDocument ? this.images.mapDocumentToImageDto(site.mapDocument) : null,
    }
  }

  /** The whole details block from the body; a changed normalised terms text starts a new terms version (design §5). */
  patchSiteDetailsFromDto(dto: UpdateSiteDetailsDto, site: DetailsColumns, extra: SiteDetailsExtra): SiteDetailsData {
    const termsText = normaliseText(dto.termsText)
    const termsChanged = termsText !== normaliseText(site.termsText)
    return {
      tagline: singleLine(dto.tagline),
      description: normaliseText(dto.description),
      addressStreet: singleLine(dto.addressStreet),
      addressPostalCode: singleLine(dto.addressPostalCode),
      addressCity: singleLine(dto.addressCity),
      addressNote: singleLine(dto.addressNote),
      latitude: dto.latitude,
      longitude: dto.longitude,
      contactPhoneE164: extra.contactPhoneE164,
      contactEmail: singleLine(dto.contactEmail)?.toLowerCase() ?? null,
      // An unchanged text keeps its stored form: only a real change rewrites it.
      termsText: termsChanged ? termsText : site.termsText,
      rulesText: normaliseText(dto.rulesText),
      privacyText: normaliseText(dto.privacyText),
      termsVersion: termsChanged ? site.termsVersion + 1 : site.termsVersion,
      termsUpdatedAt: termsChanged ? extra.now : site.termsUpdatedAt,
      mapDocumentId: extra.mapDocumentId,
      updatedBy: extra.updatedBy,
    }
  }
}
