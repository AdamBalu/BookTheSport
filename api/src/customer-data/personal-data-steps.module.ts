import { Module } from '@nestjs/common'

import { BookingPersonalData } from '../booking/personal-data/booking-personal-data'
import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService } from '../config/app-config.service'
import { ProductsPersonalData } from '../products/data/products-personal-data'
import { PERSONAL_DATA_STEPS, PersonalDataStep } from './personal-data.port'
import { CustomerPersonalData } from './steps/customer-personal-data'
import { ImportPersonalData } from './steps/import-personal-data'
import { PaymentsPersonalData } from './steps/payments-personal-data'

/**
 * The one binding of the personal-data steps (customer-data-gdpr design §7.1, the ADR-0060 pattern): a fixed, ordered
 * list built in this file only, from the steps' class files, never a module, so no cycle forms; the steps inject nothing,
 * so they are instantiated here. A factory only for the key the import's step takes as an argument (data migration plan
 * P13). `CustomerPersonalData` stays last: it clears the link and the e-mail the others read.
 */
@Module({
  imports: [AppConfigModule],
  providers: [
    {
      provide: PERSONAL_DATA_STEPS,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): readonly PersonalDataStep[] => [
        new BookingPersonalData(),
        new PaymentsPersonalData(),
        new ProductsPersonalData(),
        new ImportPersonalData(config.importTombstoneKey),
        new CustomerPersonalData(),
      ],
    },
  ],
  exports: [PERSONAL_DATA_STEPS],
})
export class PersonalDataStepsModule {}
