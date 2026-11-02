import { ImportCronModule } from '../import/cron/import-cron.module'
import { ImportPurgeTask } from '../import/cron/import-purge.task'
import { runTask } from './utils/run-task'

void runTask(ImportCronModule, ImportPurgeTask)
