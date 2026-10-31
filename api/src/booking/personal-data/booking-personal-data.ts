import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../../customer-data/personal-data.port'
import { exportBookingData } from './booking-personal-data.export'

/**
 * The booking step of the personal-data port (customer-data-gdpr design §7.1). It injects nothing (depcruise
 * `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class BookingPersonalData implements PersonalDataStep {
  readonly name = 'booking'

  blockers(): Promise<StepBlocker[]> {
    return Promise.reject(new Error('The erasure core owns the blockers of this step.'))
  }

  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    return exportBookingData(tx, input)
  }

  erase(): Promise<Record<string, number>> {
    return Promise.reject(new Error('The erasure core owns the erasure of this step.'))
  }
}
