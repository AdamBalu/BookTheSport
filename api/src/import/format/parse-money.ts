import { RowProblem } from './format.types'

/** Amounts are stored in `Int` columns, so anything larger could never load. */
const MAX_MINOR = 2_147_483_647

const MONEY = /^(-?)(\d+)(?:\.(\d+))?$/

const problem = (code: RowProblem['code']): RowProblem => ({ code, column: null, severity: 'blocker' })

/**
 * Major units with a dot to integer minor units, by digits and never through a float (NFR-9). No grouping, no comma, no
 * exponent: a mapping profile turns a decimal comma into a dot at `adapt`.
 */
export const parseMoney = (text: string, decimals: number): number | RowProblem => {
  const match = MONEY.exec(text)
  if (!match) {
    return problem('MONEY_INVALID')
  }
  const [, sign, whole = '', fraction = ''] = match
  if (fraction.length > decimals) {
    return problem('MONEY_TOO_MANY_DECIMALS')
  }
  const minor = BigInt(whole + fraction.padEnd(decimals, '0'))
  if (minor > BigInt(MAX_MINOR)) {
    return problem('MONEY_INVALID')
  }
  const value = Number(minor)
  return sign && value !== 0 ? -value : value
}
