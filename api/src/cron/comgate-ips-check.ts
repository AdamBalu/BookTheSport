import { ComgateIpsCheckTask } from '../payments/cron/comgate-ips-check.task'
import { PaymentsCronModule } from '../payments/cron/payments-cron.module'
import { runTask } from './utils/run-task'

void runTask(PaymentsCronModule, ComgateIpsCheckTask)
