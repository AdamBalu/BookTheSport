import { Injectable } from '@nestjs/common'

import { BillingDocumentKind, CentreCompany, Country, Currency, NumberSeries } from '../../../generated/prisma'
import { CompanyDto, NumberSeriesDto, PatchCompanyDto } from './company.dto'
import { BillingDocumentKindEnum, CountryEnum } from './company.enum'

/** The values an admin edits. */
export type CompanyFields = Pick<CentreCompany, 'legalName' | 'ico' | 'dic' | 'addressLines' | 'country' | 'vatPayer'>

interface CompanyExtra {
  currency: Currency
  complete: boolean
}

const COUNTRIES: Record<Country, CountryEnum> = { [Country.CZ]: CountryEnum.CZ, [Country.SK]: CountryEnum.SK }

const COUNTRY_OF_DTO: Record<CountryEnum, Country> = { [CountryEnum.CZ]: Country.CZ, [CountryEnum.SK]: Country.SK }

const KINDS: Record<BillingDocumentKind, BillingDocumentKindEnum> = {
  [BillingDocumentKind.receipt]: BillingDocumentKindEnum.RECEIPT,
  [BillingDocumentKind.invoice]: BillingDocumentKindEnum.INVOICE,
  [BillingDocumentKind.credit_note]: BillingDocumentKindEnum.CREDIT_NOTE,
}

const KIND_OF_DTO: Record<BillingDocumentKindEnum, BillingDocumentKind> = {
  [BillingDocumentKindEnum.RECEIPT]: BillingDocumentKind.receipt,
  [BillingDocumentKindEnum.INVOICE]: BillingDocumentKind.invoice,
  [BillingDocumentKindEnum.CREDIT_NOTE]: BillingDocumentKind.credit_note,
}

@Injectable()
export class CompanyMapper {
  /** What a centre reads before its first save, and what that save starts from: only the currency hints at a country. */
  emptyCompanyFields(currency: Currency): CompanyFields {
    return {
      legalName: '',
      ico: null,
      dic: null,
      addressLines: [],
      country: currency === Currency.EUR ? Country.SK : Country.CZ,
      vatPayer: false,
    }
  }

  mapCompanyToDto(company: CompanyFields, extra: CompanyExtra): CompanyDto {
    return {
      legalName: company.legalName,
      ico: company.ico,
      dic: company.dic,
      addressLines: company.addressLines,
      country: COUNTRIES[company.country],
      vatPayer: company.vatPayer,
      currency: extra.currency,
      complete: extra.complete,
    }
  }

  /** The company's fields with the request's keys applied. */
  patchCompanyFromDto(dto: PatchCompanyDto, company: CompanyFields): CompanyFields {
    return {
      legalName: dto.legalName ?? company.legalName,
      ico: dto.ico === undefined ? company.ico : dto.ico,
      dic: dto.dic === undefined ? company.dic : dto.dic,
      addressLines: dto.addressLines ?? company.addressLines,
      country: dto.country === undefined ? company.country : COUNTRY_OF_DTO[dto.country],
      vatPayer: dto.vatPayer ?? company.vatPayer,
    }
  }

  mapNumberSeriesToDto(series: NumberSeries): NumberSeriesDto {
    return {
      kind: KINDS[series.kind],
      pattern: series.pattern,
      year: series.year,
      nextNumber: series.nextNumber,
    }
  }

  mapArrayNumberSeriesToDto(series: NumberSeries[]): NumberSeriesDto[] {
    return series.map((row) => this.mapNumberSeriesToDto(row))
  }

  mapKindFromDto(kind: BillingDocumentKindEnum): BillingDocumentKind {
    return KIND_OF_DTO[kind]
  }
}
