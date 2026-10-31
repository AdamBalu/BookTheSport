import { Module } from '@nestjs/common'

import { PERSONAL_DATA_STEPS, PersonalDataStep } from './personal-data.port'

/**
 * The one binding of the personal-data steps (customer-data-gdpr design §7.1, the ADR-0060 pattern): a fixed, ordered
 * list built in this file only, from the steps' class files, never a module, so no cycle forms; the steps inject nothing,
 * so they are instantiated here. Booking and customer arrive with the erasure core (T2).
 */
@Module({
  providers: [{ provide: PERSONAL_DATA_STEPS, useValue: [] satisfies readonly PersonalDataStep[] }],
  exports: [PERSONAL_DATA_STEPS],
})
export class PersonalDataStepsModule {}
