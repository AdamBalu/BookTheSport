import { BookingCronModule } from '../booking/cron/booking-cron.module'
import { BookingRemindersTask } from '../booking/cron/booking-reminders.task'
import { runTask } from './utils/run-task'

void runTask(BookingCronModule, BookingRemindersTask)
