import { Global, Module } from '@nestjs/common'

import { BookingProfileMerge } from '../../booking/merge/booking-profile-merge'
import { ImportProfileMerge } from '../../import/merge/import-profile-merge'
import { ProductsProfileMerge } from '../../products/merge/products-profile-merge'
import { LedgerProfileMerge } from '../../sales/ledger/ledger-profile-merge'
import { PROFILE_MERGE_STEPS, ProfileMergeStep } from './profile-merge.port'

/**
 * The one binding of the merge steps (customers design §7.3, the ADR-0038 pattern): a fixed, ordered list built in this
 * file only. Each later card that owns customer rows (credit, passes and membership products, benefit cards, check-in,
 * the import) appends its step class here. Only the steps' class files are imported, never a module, so no cycle forms;
 * the steps inject nothing, so they are instantiated here.
 */
@Global()
@Module({
  providers: [
    {
      provide: PROFILE_MERGE_STEPS,
      useValue: [
        new BookingProfileMerge(),
        new LedgerProfileMerge(),
        new ProductsProfileMerge(),
        new ImportProfileMerge(),
      ] satisfies readonly ProfileMergeStep[],
    },
  ],
  exports: [PROFILE_MERGE_STEPS],
})
export class ProfileMergeModule {}
