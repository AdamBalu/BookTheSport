import { devTotpSecret, totp, totpWith } from '../support/totp.ts'

// Prints the current TOTP code of a seeded staff test user:   npm run -s totp -- test-reception
// For a base32 key (e.g. from the OTP setup page):           npm run -s totp -- --base32 <key>
// Checks the implementation against the RFC 6238 vector:     npm run -s totp -- --self-test

const RFC_6238_SECRET = '12345678901234567890'
const RFC_6238_CASES = [
  { seconds: 59, digits: 8, expected: '94287082' },
  { seconds: 59, digits: 6, expected: '287082' },
  { seconds: 1111111109, digits: 8, expected: '07081804' },
  { seconds: 20000000000, digits: 8, expected: '65353130' },
]
const USAGE = 'Usage: npm run -s totp -- <username> | --base32 <key> | --self-test'

const selfTest = (): number => {
  const failures = RFC_6238_CASES.filter(
    ({ seconds, digits, expected }) =>
      totpWith(RFC_6238_SECRET, { now: new Date(seconds * 1000), digits }) !== expected,
  )
  for (const { seconds, digits, expected } of failures) {
    process.stderr.write(`FAIL T=${String(seconds)} digits=${String(digits)}: expected ${expected}\n`)
  }
  process.stdout.write(
    failures.length === 0 ? `RFC 6238 self-test passed (${String(RFC_6238_CASES.length)} vectors)\n` : '',
  )
  return failures.length === 0 ? 0 : 1
}

const main = (args: string[]): number => {
  const [first, second] = args
  if (first === '--self-test') {
    return selfTest()
  }
  if (first === '--base32' && second) {
    process.stdout.write(`${totpWith(second, { encoding: 'base32' })}\n`)
    return 0
  }
  if (first && !first.startsWith('--')) {
    process.stdout.write(`${totp(devTotpSecret(first))}\n`)
    return 0
  }
  process.stderr.write(`${USAGE}\n`)
  return 2
}

process.exitCode = main(process.argv.slice(2))
