// `npm run notifications:loop`: what hosting's cron will do (notifications design §13), for dev and the live copy only.
// Every 30 s it runs the reminder sweep, then the send worker, one after the other. `-- --built` runs `dist/cron/*.js`
// (the live copy, after `nest build`); without it the sources run through ts-node. A failed task is reported by its own
// log line and exit code, and the next round runs anyway. Ctrl+C stops it.
import { spawn } from 'node:child_process'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'

import 'dotenv/config'

const ROUND_MS = 30_000
const TASKS = ['booking-reminders', 'notifications-send']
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

const built = process.argv.includes('--built')
const argsOf = (task) =>
  built ? [`dist/cron/${task}.js`] : ['-r', 'ts-node/register/transpile-only', `src/cron/${task}.ts`]

const run = (task) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, argsOf(task), { stdio: 'inherit' })
    child.on('error', (err) => {
      process.stderr.write(`${task} did not start: ${err.message}\n`)
      resolve()
    })
    child.on('exit', (code) => {
      if (code !== 0) process.stderr.write(`${task} exited with ${String(code)}; the next round runs anyway.\n`)
      resolve()
    })
  })

process.stdout.write(
  `notifications:loop: ${TASKS.join(', ')} every ${String(ROUND_MS / 1000)} s, mail to ${mailHost}.\n`,
)
for (;;) {
  const startedAt = Date.now()
  for (const task of TASKS) await run(task)
  await sleep(Math.max(0, ROUND_MS - (Date.now() - startedAt)))
}
