import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BillingDocumentKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { NumberSeriesService } from '../../sales/billing/number-series.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { ConfigScope } from '../../tenancy/config-scope'
import { CompanyDto, NumberSeriesDto, PatchCompanyDto, PatchNumberSeriesDto } from './company.dto'
import { BillingDocumentKindEnum } from './company.enum'
import { CompanyFields, CompanyMapper } from './company.mapper'

const SERIES_KINDS = Object.values(BillingDocumentKind).length

const COMPANY_SELECT = {
  id: true,
  legalName: true,
  ico: true,
  dic: true,
  addressLines: true,
  country: true,
  vatPayer: true,
} as const

const auditedFields = (company: CompanyFields): Record<string, unknown> => ({
  legalName: company.legalName,
  ico: company.ico,
  dic: company.dic,
  addressLines: company.addressLines,
  country: company.country,
  vatPayer: company.vatPayer,
})

/** ADM-4 (payments design §2.10): the details a document prints and the series that number it. */
@Injectable()
export class CompanyService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly series: NumberSeriesService,
    private readonly audit: AuditService,
    private readonly mapper: CompanyMapper,
  ) {}

  async get(): Promise<CompanyDto> {
    const company = await this.txHost.tx.centreCompany.findUnique({
      where: { centreId: this.scope.centreId() },
      select: COMPANY_SELECT,
    })
    return this.toDto(company ?? this.mapper.emptyCompanyFields(this.scope.currency()))
  }

  /**
   * Autosave of one field. The lock keeps two fields saved at once from both creating the centre's row; the first save
   * supplies the columns with no default.
   */
  async patch(dto: PatchCompanyDto): Promise<CompanyDto> {
    await this.scope.lock()
    const centreId = this.scope.centreId()
    const current = await this.txHost.tx.centreCompany.findUnique({ where: { centreId }, select: COMPANY_SELECT })
    const base = current ?? this.mapper.emptyCompanyFields(this.scope.currency())
    if (Object.values(dto).every((value) => value === undefined)) return this.toDto(base)
    const fields = this.mapper.patchCompanyFromDto(dto, base)
    const updatedBy = this.scope.updatedBy()
    const saved = await this.txHost.tx.centreCompany.upsert({
      where: { centreId },
      create: { ...fields, centreId, updatedBy },
      update: { ...fields, updatedBy },
      select: COMPANY_SELECT,
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentreCompany',
      entityId: saved.id,
      oldValues: current && auditedFields(current),
      newValues: auditedFields(saved),
    })
    return this.toDto(saved)
  }

  /** Payments design §2.10's gate: a receipt cannot be printed without these. `tx` runs in the centre it asks about. */
  async isComplete(tx: TenantTx): Promise<boolean> {
    const company = await tx.centreCompany.findFirst({ select: { legalName: true, ico: true, addressLines: true } })
    if (!company || company.legalName === '' || company.ico === null || company.addressLines.length === 0) return false
    return (await tx.numberSeries.count()) === SERIES_KINDS
  }

  async getNumberSeries(): Promise<NumberSeriesDto[]> {
    return this.mapper.mapArrayNumberSeriesToDto(await this.series.getAll())
  }

  async patchNumberSeries(kind: BillingDocumentKindEnum, dto: PatchNumberSeriesDto): Promise<NumberSeriesDto> {
    return this.mapper.mapNumberSeriesToDto(await this.series.patch(this.mapper.mapKindFromDto(kind), dto))
  }

  private async toDto(company: CompanyFields): Promise<CompanyDto> {
    return this.mapper.mapCompanyToDto(company, {
      currency: this.scope.currency(),
      complete: await this.isComplete(this.txHost.tx),
    })
  }
}
