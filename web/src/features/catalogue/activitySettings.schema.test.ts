import { catalogueName } from './activitySettings.schema'

describe('catalogueName', () => {
  const name = catalogueName(60)

  it('measures the name as the api stores it: trimmed and NFC', () => {
    expect(name.safeParse(`  ${'a'.repeat(60)}  `).success).toBe(true)
    expect(name.safeParse('é'.repeat(60)).success).toBe(true)
    expect(name.parse(' Kurt 1 ')).toBe('Kurt 1')
    expect(name.safeParse('a'.repeat(61)).error?.issues[0]?.message).toBe('validation.tooLong')
  })

  it('refuses a blank name', () => {
    expect(name.safeParse('   ').error?.issues[0]?.message).toBe('validation.required')
  })
})
