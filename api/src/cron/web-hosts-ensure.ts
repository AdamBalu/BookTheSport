import { PlatformCronModule } from '../platform/cron/platform-cron.module'
import { WebHostsEnsureTask } from '../platform/cron/web-hosts-ensure.task'
import { runTask } from './utils/run-task'

void runTask(PlatformCronModule, WebHostsEnsureTask)
