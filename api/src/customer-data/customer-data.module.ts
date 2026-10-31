import { Module } from '@nestjs/common'

import { PersonalDataStepsModule } from './personal-data-steps.module'

/** GDPR-1, GDPR-2, GDPR-4, XC-16 (customer-data-gdpr design §4): the erasure core, the export and the retention job. */
@Module({ imports: [PersonalDataStepsModule] })
export class CustomerDataModule {}
