// Preload of a stack's processes (scripts/test-stack.mjs): a process that ends on its own says so in its log. A log with
// no such line means something outside stopped the process.
process.on('exit', (code) => {
  console.error(
    `[test-stack] ${new Date().toISOString()} process ${String(process.pid)} exits with code ${String(code)}`,
  )
})
