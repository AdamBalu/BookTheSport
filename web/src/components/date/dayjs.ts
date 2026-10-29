import dayjs from 'dayjs'
import timezone from 'dayjs/plugin/timezone'
import utc from 'dayjs/plugin/utc'

import 'dayjs/locale/cs'
import 'dayjs/locale/en'

dayjs.extend(utc)
dayjs.extend(timezone)

export type { Dayjs } from 'dayjs'
export { dayjs }
