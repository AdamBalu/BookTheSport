import { dragBlock, liveBlocks, tapCell, type TapRules } from './timeline.model'

const slot = (startMinute: number) => ({ startMinute, startsAt: '', priceMinor: null })
const rules: TapRules = {
  resources: [
    { id: 'k2', freeSlots: [1020, 1050, 1080, 1110, 1140].map(slot) },
    { id: 'k3', freeSlots: [1080, 1140].map(slot) },
    { id: 'k4', freeSlots: [1080, 1110].map(slot) },
  ],
  slotMinutes: 30,
  courtLimit: 2,
}

describe('tapCell (one block per court)', () => {
  it('starts a 30-minute block on an empty court, another court at its own time', () => {
    const one = tapCell(rules, [], 'k2', 1080)
    expect(one).toEqual({ kind: 'select', blocks: [{ resourceId: 'k2', start: 1080, minutes: 30 }] })
    expect(tapCell(rules, [{ resourceId: 'k2', start: 1080, minutes: 30 }], 'k4', 1110)).toEqual({
      kind: 'select',
      blocks: [
        { resourceId: 'k2', start: 1080, minutes: 30 },
        { resourceId: 'k4', start: 1110, minutes: 30 },
      ],
    })
  })

  it('extends after and before, ends inside, removes on the start', () => {
    const block = { resourceId: 'k2', start: 1080, minutes: 30 }
    expect(tapCell(rules, [block], 'k2', 1140)).toEqual({ kind: 'select', blocks: [{ ...block, minutes: 90 }] })
    expect(tapCell(rules, [block], 'k2', 1020)).toEqual({
      kind: 'select',
      blocks: [{ resourceId: 'k2', start: 1020, minutes: 90 }],
    })
    expect(tapCell(rules, [{ ...block, minutes: 90 }], 'k2', 1110)).toEqual({
      kind: 'select',
      blocks: [{ ...block, minutes: 60 }],
    })
    expect(tapCell(rules, [block], 'k2', 1080)).toEqual({ kind: 'select', blocks: [] })
  })

  it('refuses an extension over a taken slot, naming it, and a court over the limit', () => {
    expect(tapCell(rules, [{ resourceId: 'k3', start: 1080, minutes: 30 }], 'k3', 1140)).toEqual({
      kind: 'notFree',
      resourceId: 'k3',
      minute: 1110,
    })
    const two = [
      { resourceId: 'k2', start: 1080, minutes: 30 },
      { resourceId: 'k4', start: 1080, minutes: 30 },
    ]
    expect(tapCell(rules, two, 'k3', 1080)).toEqual({ kind: 'limit' })
  })
})

describe('liveBlocks', () => {
  it('drops a block the refreshed day no longer has free', () => {
    expect(
      liveBlocks(rules, [
        { resourceId: 'k2', start: 1080, minutes: 60 },
        { resourceId: 'k3', start: 1080, minutes: 60 },
      ]),
    ).toEqual([{ resourceId: 'k2', start: 1080, minutes: 60 }])
  })
})

describe('dragBlock (mouse drag along one court)', () => {
  it('selects the dragged range in either direction', () => {
    expect(dragBlock(rules, [], 'k2', 1050, 1110)).toEqual({
      kind: 'select',
      blocks: [{ resourceId: 'k2', start: 1050, minutes: 90 }],
    })
    expect(dragBlock(rules, [], 'k2', 1110, 1020)).toEqual({
      kind: 'select',
      blocks: [{ resourceId: 'k2', start: 1020, minutes: 120 }],
    })
  })

  it('stops at the last free slot before a taken one', () => {
    expect(dragBlock(rules, [], 'k3', 1080, 1140)).toEqual({
      kind: 'select',
      blocks: [{ resourceId: 'k3', start: 1080, minutes: 30 }],
    })
  })

  it("resizes the court's block from its edge and refuses a new court over the limit", () => {
    const block = { resourceId: 'k2', start: 1050, minutes: 60 }
    expect(dragBlock(rules, [block], 'k2', 1080, 1140)).toEqual({
      kind: 'select',
      blocks: [{ resourceId: 'k2', start: 1050, minutes: 120 }],
    })
    const two = [block, { resourceId: 'k4', start: 1080, minutes: 30 }]
    expect(dragBlock(rules, two, 'k3', 1080, 1080)).toEqual({ kind: 'limit' })
  })
})
