import { Module } from '@nestjs/common'

import { BookingPersonalData } from '../booking/personal-data/booking-personal-data'
import { ProductsPersonalData } from '../products/data/products-personal-data'
import { PERSONAL_DATA_STEPS, PersonalDataStep } from './personal-data.port'
import { CustomerPersonalData } from './steps/customer-personal-data'
import { PaymentsPersonalData } from './steps/payments-personal-data'

/**
 * The one binding of the personal-data steps (customer-data-gdpr design §7.1, the ADR-0060 pattern): a fixed, ordered
 * list built in this file only, from the steps' class files, never a module, so no cycle forms; the steps inject nothing,
 * so they are instantiated here.
 */
@Module({
  providers: [
    {
      provide: PERSONAL_DATA_STEPS,
      useValue: [
        new BookingPersonalData(),
        new PaymentsPersonalData(),
        new ProductsPersonalData(),
        new CustomerPersonalData(),
      ] satisfies readonly PersonalDataStep[],
    },
  ],
  exports: [PERSONAL_DATA_STEPS],
})
export class PersonalDataStepsModule {}
