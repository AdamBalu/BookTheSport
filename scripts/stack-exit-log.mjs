// Preload of a stack's processes (scripts/test-stack.mjs): a process that ends on its own says so in its log. A log with
// no such line means something outside stopped the process.
process.on('exit', (code) => {
  console.error(
    `[test-stack] ${new Date().toISOString()} process ${String(process.pid)} exits with code ${String(code)}`,
  )
})
// A signal otherwise ends the process with no 'exit' event, so it would read as stopped from outside with no reason.
const SIGNAL_EXIT_CODE = 128
for (const signal of ['SIGBREAK', 'SIGHUP', 'SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    console.error(`[test-stack] ${new Date().toISOString()} process ${String(process.pid)} got ${signal}`)
    process.exit(SIGNAL_EXIT_CODE)
  })
