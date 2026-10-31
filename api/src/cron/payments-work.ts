import { PaymentsCronModule } from '../payments/cron/payments-cron.module'
import { PaymentsWorkTask } from '../payments/cron/payments-work.task'
import { runTask } from './utils/run-task'

void runTask(PaymentsCronModule, PaymentsWorkTask)
