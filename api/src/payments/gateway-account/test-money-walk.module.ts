import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { BookingModule } from '../../booking/booking.module'
import { ProductsModule } from '../../products/products.module'
import { SalesModule } from '../../sales/sales.module'
import { TestHoldingVoids } from '../products/test-holding-voids.service'
import { TestMoneyWalk } from './test-money-walk.service'

/** What the switch to live takes back, on its own: a restore needs it too, and never the money routes (payments design §7). */
@Module({
  imports: [AuditModule, BookingModule, ProductsModule, SalesModule],
  providers: [TestHoldingVoids, TestMoneyWalk],
  exports: [TestMoneyWalk],
})
export class TestMoneyWalkModule {}
