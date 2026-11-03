import { activitiesStep } from './activities'
import { addOnsStep } from './add-ons'
import { benefitProvidersStep } from './benefit-providers'
import { billingDocumentsStep } from './billing-documents'
import { bookingsStep } from './bookings'
import { centreSettingsStep } from './centre-settings'
import { companyStep } from './company'
import { consentsStep } from './consents'
import { creditBalancesStep } from './credit-balances'
import { customerGroupsStep } from './customer-groups'
import { customerNotesStep } from './customer-notes'
import { customersStep } from './customers'
import { debtsStep } from './debts'
import { discountCodesStep } from './discount-codes'
import { giftVouchersStep } from './gift-vouchers'
import { groupMembershipsStep } from './group-memberships'
import { membershipsStep } from './memberships'
import { numberSeriesStep } from './number-series'
import { closuresStep, openingExceptionsStep, openingHoursStep } from './opening-hours'
import { passesStep } from './passes'
import { pastPaymentsStep } from './past-payments'
import { priceListsStep } from './price-lists'
import { productsStep } from './products'
import { resourcesStep } from './resources'
import { ImportStep } from './step.types'
import { visitsStep } from './visits'

/**
 * Data migration design §3.3, §7.7: the commit's order, a fixed array like `PROFILE_MERGE_STEPS`. A file with rows and no step
 * here makes `commit` refuse, so nothing drops silently. `import-steps.e2e-spec` pins this against `FORMAT_FILES`.
 */
export const IMPORT_STEPS: readonly ImportStep[] = [
  centreSettingsStep,
  companyStep,
  numberSeriesStep,
  activitiesStep,
  resourcesStep,
  addOnsStep,
  openingHoursStep,
  openingExceptionsStep,
  closuresStep,
  customerGroupsStep,
  priceListsStep,
  benefitProvidersStep,
  productsStep,
  discountCodesStep,
  customersStep,
  consentsStep,
  customerNotesStep,
  groupMembershipsStep,
  passesStep,
  membershipsStep,
  giftVouchersStep,
  bookingsStep,
  visitsStep,
  debtsStep,
  creditBalancesStep,
  pastPaymentsStep,
  billingDocumentsStep,
]
