import { BookingCronModule } from '../booking/cron/booking-cron.module'
import { BookingHoldsExpireTask } from '../booking/cron/booking-holds-expire.task'
import { runTask } from './utils/run-task'

void runTask(BookingCronModule, BookingHoldsExpireTask)
