import { PaymentMethod } from '../../../generated/prisma'
import { CentreModuleEnum, CentreModuleSet } from '../../tenancy/centre-modules'

const METHOD_MODULES: Readonly<Record<PaymentMethod, CentreModuleEnum>> = {
  [PaymentMethod.gateway]: CentreModuleEnum.ONLINE_PAYMENTS,
  [PaymentMethod.credit]: CentreModuleEnum.CREDIT,
  [PaymentMethod.pass]: CentreModuleEnum.PASSES,
  [PaymentMethod.voucher]: CentreModuleEnum.VOUCHERS,
  [PaymentMethod.benefit_card]: CentreModuleEnum.BENEFIT_CARDS,
}

/** Centre modules design §7.3: what an activity takes now. The column keeps its value, so switching on restores it (§2, 17). */
export const effectivePaymentMethods = (
  methods: readonly PaymentMethod[],
  set: CentreModuleSet,
): readonly PaymentMethod[] => methods.filter((method) => set[METHOD_MODULES[method]])
