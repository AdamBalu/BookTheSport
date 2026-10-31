import { CustomerAnonymiseTask } from '../customer-data/cron/customer-anonymise.task'
import { CustomerDataCronModule } from '../customer-data/cron/customer-data-cron.module'
import { runTask } from './utils/run-task'

void runTask(CustomerDataCronModule, CustomerAnonymiseTask)
