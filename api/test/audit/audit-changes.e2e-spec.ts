import { flattenChanges } from '../../src/audit/log/audit-changes'

const CAP = 10

/** Centre administration design §2.2, §13.6: stored values to a row's leaf diffs. Pure. */
describe('flattenChanges', () => {
  it('yields the leaf that differs with its path, through objects and lists of objects', () => {
    const before = { name: 'Zima', rows: [{ day: 1, priceMinor: 30000 }], nested: { flag: true } }
    const after = { name: 'Zima', rows: [{ day: 1, priceMinor: 35000 }], nested: { flag: false } }
    expect(flattenChanges(before, after, CAP)).toEqual({
      changes: [
        { field: 'rows.0.priceMinor', kind: 'money', from: '30000', to: '35000' },
        { field: 'nested.flag', kind: 'boolean', from: 'true', to: 'false' },
      ],
      more: 0,
    })
  })

  it('reads a null side as created or deleted, and a list element that appeared leaf by leaf', () => {
    expect(flattenChanges(null, { role: 'reception' }, CAP).changes).toEqual([
      { field: 'role', kind: 'text', from: null, to: 'reception' },
    ])
    expect(flattenChanges({ role: 'reception' }, null, CAP).changes).toEqual([
      { field: 'role', kind: 'text', from: 'reception', to: null },
    ])
    expect(flattenChanges({ rows: [] }, { rows: [{ priceMinor: 100 }] }, CAP).changes).toEqual([
      { field: 'rows.0.priceMinor', kind: 'money', from: null, to: '100' },
    ])
  })

  it('caps the row and counts the rest', () => {
    const after = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`field${String(i)}`, i]))
    const { changes, more } = flattenChanges({}, after, CAP)
    expect(changes).toHaveLength(CAP)
    expect(more).toBe(3)
    expect(flattenChanges({}, after, Number.MAX_SAFE_INTEGER).more).toBe(0)
  })

  it('types money by the name, boolean and date by the value, anything else as text', () => {
    expect(
      flattenChanges(
        {},
        {
          feeMinor: 0,
          canExport: true,
          validFrom: '2026-10-31',
          at: '2026-10-31T10:00:00.000Z',
          name: '2026-10-31 je sobota',
          minutes: 60,
        },
        CAP,
      ).changes.map(({ field, kind }) => [field, kind]),
    ).toEqual([
      ['feeMinor', 'money'],
      ['canExport', 'boolean'],
      ['validFrom', 'date'],
      ['at', 'date'],
      ['name', 'text'],
      ['minutes', 'text'],
    ])
  })

  it('keeps a list of plain values as one leaf: a contact edit names its fields', () => {
    expect(flattenChanges({}, { changedFields: ['phone', 'email'] }, CAP).changes).toEqual([
      { field: 'changedFields', kind: 'text', from: null, to: 'phone, email' },
    ])
  })

  it('never reads an anchor as a change, and an unchanged value is no change', () => {
    expect(
      flattenChanges(
        { customerProfileId: 'a', validTo: null },
        { customerProfileId: 'a', validTo: '2026-11-01', profileAId: 'b', profileBId: 'c' },
        CAP,
      ).changes,
    ).toEqual([{ field: 'validTo', kind: 'date', from: null, to: '2026-11-01' }])
    expect(flattenChanges({ name: 'x', list: [1, 2] }, { name: 'x', list: [1, 2] }, CAP)).toEqual({
      changes: [],
      more: 0,
    })
  })

  it('reads an action that is no change of state as null → true (`oldValues: {}`, T1)', () => {
    expect(flattenChanges({}, { invitationResent: true }, CAP).changes).toEqual([
      { field: 'invitationResent', kind: 'boolean', from: null, to: 'true' },
    ])
  })
})
