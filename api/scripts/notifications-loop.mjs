// `npm run notifications:loop`: what hosting's cron will do (notifications design §13), for dev and the live copy only.
// Every background job runs at its own cadence, one at a time, from the first round on. `-- --built` runs
// `dist/cron/*.js` (the live copy, after `nest build`); without it the sources run through ts-node. A failed task is
// reported by its own log line and exit code, and the others run anyway. Ctrl+C stops it.
import { spawn } from 'node:child_process'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'
import { setTimeout as sleep } from 'node:timers/promises'

import 'dotenv/config'

const ROUND_MS = 30_000
const MINUTE_MS = 60_000
// A timer may fire a moment early; that must not cost a task its round.
const DUE_SLACK_MS = 1_000
// Tasks run one at a time, so a task that hangs would stop the rest.
const TASK_LIMIT_MS = 5 * MINUTE_MS
// customer-anonymise is deliberately absent: its erasures are final, and this loop runs on the shared dev database.
// payments-work runs only against the local simulator: it renders documents and sends refunds (see COMGATE_API_URL below).
// The order a round runs its due tasks in: the send worker last, so what the others queue goes out in the same round.
const TASKS = [
  { name: 'booking-holds-expire', everyMs: MINUTE_MS },
  { name: 'booking-reminders', everyMs: ROUND_MS },
  { name: 'booking-complete', everyMs: 5 * MINUTE_MS },
  { name: 'student-status-expiry', everyMs: 24 * 60 * MINUTE_MS },
  { name: 'products-work', everyMs: 5 * MINUTE_MS },
  { name: 'payments-work', everyMs: MINUTE_MS },
  { name: 'notifications-send', everyMs: ROUND_MS },
]
const LOCAL_MAIL_HOSTS = ['localhost', '127.0.0.1', '::1', 'mailpit']

const env = process.env.ENV ?? ''
if (['stage', 'production'].includes(env)) {
  process.stderr.write(
    `notifications:loop runs in dev only, and ENV is ${env}. Hosting's cron runs these tasks there.\n`,
  )
  process.exit(1)
}
const mailHost = process.env.SMTP_HOST ?? 'localhost'
if (!LOCAL_MAIL_HOSTS.includes(mailHost)) {
  process.stderr.write(`notifications:loop sends to Mailpit only, and SMTP_HOST is ${mailHost}.\n`)
  process.exit(1)
}

// A refund or a status call must never leave for the real gateway from a dev copy. Unset, the api's default is the real URL.
const gatewayIsLocal = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.COMGATE_API_URL ?? '')
const DUE = TASKS.filter(({ name }) => name !== 'payments-work' || gatewayIsLocal)
if (!gatewayIsLocal)
  process.stderr.write('notifications:loop skips payments-work: COMGATE_API_URL is not the local simulator.\n')

const built = process.argv.includes('--built')
const argsOf = (task) =>
  built ? [`dist/cron/${task}.js`] : ['-r', 'ts-node/register/transpile-only', `src/cron/${task}.ts`]

const reportFailure = (text) =>
  process.stderr.write(`${new Date().toISOString()} ${text}; the other tasks run anyway.\n`)

const run = (task) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, argsOf(task), { stdio: 'inherit' })
    const limit = setTimeout(() => {
      reportFailure(`${task} ran past ${String(TASK_LIMIT_MS / MINUTE_MS)} min and is being stopped`)
      child.kill()
    }, TASK_LIMIT_MS)
    child.on('error', (err) => {
      clearTimeout(limit)
      reportFailure(`${task} did not start: ${err.message}`)
      resolve()
    })
    child.on('exit', (code, signal) => {
      clearTimeout(limit)
      if (code !== 0) reportFailure(`${task} exited with ${String(code ?? signal)}`)
      resolve()
    })
  })

const cadence = ({ name, everyMs }) => `${name} every ${String(everyMs / 1000)} s`
process.stdout.write(`notifications:loop: ${DUE.map(cadence).join(', ')}, mail to ${mailHost}.\n`)

// A task's "last ran" is the start of its round, not its own start: how long the tasks before it took would otherwise
// shift it, and a 30 s task could then miss every other round.
const lastRan = new Map()
for (;;) {
  const roundAt = Date.now()
  for (const { name, everyMs } of DUE) {
    if (lastRan.has(name) && roundAt - lastRan.get(name) < everyMs - DUE_SLACK_MS) continue
    lastRan.set(name, roundAt)
    await run(name)
  }
  await sleep(Math.max(0, ROUND_MS - (Date.now() - roundAt)))
}
