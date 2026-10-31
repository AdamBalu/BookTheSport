import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../personal-data.port'
import { exportCustomerData } from './customer-personal-data.export'

/**
 * The customer step of the personal-data port (customer-data-gdpr design §7.1), last because it clears the link the
 * others read. It injects nothing: `personal-data-steps.module.ts` instantiates it.
 */
export class CustomerPersonalData implements PersonalDataStep {
  readonly name = 'customer'

  blockers(): Promise<StepBlocker[]> {
    return Promise.reject(new Error('The erasure core owns the blockers of this step.'))
  }

  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    return exportCustomerData(tx, input)
  }

  erase(): Promise<Record<string, number>> {
    return Promise.reject(new Error('The erasure core owns the erasure of this step.'))
  }
}
