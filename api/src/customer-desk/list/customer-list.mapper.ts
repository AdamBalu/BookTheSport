import { Injectable } from '@nestjs/common'

import { CustomerSearchMapper, SearchProfile, SearchProfileExtra } from '../search/customer-search.mapper'
import { CustomerRowDto } from './customer-list.dto'

@Injectable()
export class CustomerListMapper {
  constructor(private readonly search: CustomerSearchMapper) {}

  toRow(profile: SearchProfile, extra: SearchProfileExtra): CustomerRowDto {
    const { summary } = extra
    return {
      ...this.search.toContact(profile),
      groups: this.search.toGroups(extra.groups),
      owedMinor: summary.owedMinor,
      creditMinor: summary.creditMinor,
      standing: this.search.toStanding(profile, summary),
      lastVisitDate: summary.lastVisitDate,
      bookingCount: summary.bookingCount,
    }
  }
}
