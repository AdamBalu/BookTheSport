import { CustomerCronModule } from '../customer/cron/customer-cron.module'
import { StudentStatusExpiryTask } from '../customer/cron/student-status-expiry.task'
import { runTask } from './utils/run-task'

void runTask(CustomerCronModule, StudentStatusExpiryTask)
