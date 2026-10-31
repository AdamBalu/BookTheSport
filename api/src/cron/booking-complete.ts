import { BookingCompleteTask } from '../booking/cron/booking-complete.task'
import { BookingCronModule } from '../booking/cron/booking-cron.module'
import { runTask } from './utils/run-task'

void runTask(BookingCronModule, BookingCompleteTask)
