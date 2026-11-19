import { PlatformCronModule } from '../platform/cron/platform-cron.module'
import { TrialLifecycleTask } from '../platform/cron/trial-lifecycle.task'
import { runTask } from './utils/run-task'

void runTask(PlatformCronModule, TrialLifecycleTask)
