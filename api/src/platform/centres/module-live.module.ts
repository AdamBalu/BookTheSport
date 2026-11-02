import { Module } from '@nestjs/common'

import { BenefitModuleLive } from '../../benefit-cards/modules/benefit-module-live'
import { BookingModuleLive } from '../../booking/modules/booking-module-live'
import { PaymentsModuleLive } from '../../payments/modules/payments-module-live'
import { PassesModuleLive, VouchersModuleLive } from '../../products/modules/products-module-live'
import { CreditModuleLive } from '../../sales/credit/credit-module-live'
import { SettlementModule } from '../../sales/settlement/settlement.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { MODULE_LIVE_SOURCES, ModuleLiveSource } from './module-live.port'
import { ModuleLiveReader } from './module-live.reader'

const SOURCES = [
  BookingModuleLive,
  PassesModuleLive,
  VouchersModuleLive,
  CreditModuleLive,
  PaymentsModuleLive,
  BenefitModuleLive,
]

/** The readers of what is live (centre modules design §5, §15): this one array is where every source is listed. */
@Module({
  imports: [SettlementModule, TenancyModule],
  providers: [
    ...SOURCES,
    {
      provide: MODULE_LIVE_SOURCES,
      useFactory: (...sources: ModuleLiveSource[]): ModuleLiveSource[] => sources,
      inject: SOURCES,
    },
    ModuleLiveReader,
  ],
  exports: [ModuleLiveReader],
})
export class ModuleLiveModule {}
