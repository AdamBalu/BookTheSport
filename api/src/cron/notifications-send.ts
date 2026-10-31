import { NotificationsCronModule } from '../notifications/cron/notifications-cron.module'
import { NotificationsSendTask } from '../notifications/cron/notifications-send.task'
import { runTask } from './utils/run-task'

void runTask(NotificationsCronModule, NotificationsSendTask)
