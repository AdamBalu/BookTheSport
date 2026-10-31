import { AccountErasureFinishTask } from '../platform/cron/account-erasure-finish.task'
import { PlatformCronModule } from '../platform/cron/platform-cron.module'
import { runTask } from './utils/run-task'

void runTask(PlatformCronModule, AccountErasureFinishTask)
