import { CreditCronModule } from '../sales/credit/cron/credit-cron.module'
import { CreditExpiryTask } from '../sales/credit/cron/credit-expiry.task'
import { runTask } from './utils/run-task'

void runTask(CreditCronModule, CreditExpiryTask)
