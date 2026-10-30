import { liveSelection, tapCell, type TapRules } from './timeline.model'

const slot = (startMinute: number) => ({ startMinute, startsAt: '', priceMinor: null })
const rules: TapRules = {
  resources: [
    { id: 'k2', freeSlots: [1080, 1110, 1140].map(slot) },
    { id: 'k3', freeSlots: [1080].map(slot) },
    { id: 'k4', freeSlots: [1080, 1110].map(slot) },
  ],
  slotMinutes: 30,
  longestMinutes: 90,
  courtLimit: 2,
}

describe('tapCell', () => {
  it('starts a selection, extends it on the same court and ends it where a selected cell is tapped', () => {
    const started = tapCell(rules, null, 'k2', 1080)
    expect(started).toEqual({ kind: 'select', selection: { start: 1080, minutes: 30, resourceIds: ['k2'] } })
    const extended = tapCell(rules, { start: 1080, minutes: 30, resourceIds: ['k2'] }, 'k2', 1140)
    expect(extended).toEqual({ kind: 'select', selection: { start: 1080, minutes: 90, resourceIds: ['k2'] } })
    expect(tapCell(rules, { start: 1080, minutes: 90, resourceIds: ['k2'] }, 'k2', 1110)).toEqual({
      kind: 'select',
      selection: { start: 1080, minutes: 30, resourceIds: ['k2'] },
    })
  })

  it('adds a court in the start column, refuses one not free for the window and one over the limit', () => {
    const one = { start: 1080, minutes: 60, resourceIds: ['k2'] }
    expect(tapCell(rules, one, 'k4', 1080)).toEqual({
      kind: 'select',
      selection: { ...one, resourceIds: ['k2', 'k4'] },
    })
    expect(tapCell(rules, one, 'k3', 1080)).toEqual({ kind: 'notFree', resourceId: 'k3', minute: 1110 })
    expect(tapCell(rules, { ...one, resourceIds: ['k2', 'k4'] }, 'k3', 1080)).toEqual({ kind: 'limit' })
  })

  it('refuses an extension when one selected court is not free and restarts on another column', () => {
    const two = { start: 1080, minutes: 60, resourceIds: ['k2', 'k4'] }
    expect(tapCell(rules, two, 'k2', 1140)).toEqual({ kind: 'notFree', resourceId: 'k4', minute: 1140 })
    expect(tapCell(rules, two, 'k3', 1110)).toEqual({
      kind: 'select',
      selection: { start: 1110, minutes: 30, resourceIds: ['k3'] },
    })
  })

  it('drops a tapped start court, and the whole selection with the last one', () => {
    const two = { start: 1080, minutes: 30, resourceIds: ['k2', 'k3'] }
    expect(tapCell(rules, two, 'k3', 1080)).toEqual({ kind: 'select', selection: { ...two, resourceIds: ['k2'] } })
    expect(tapCell(rules, { ...two, resourceIds: ['k2'] }, 'k2', 1080)).toEqual({ kind: 'select', selection: null })
  })
})

describe('liveSelection', () => {
  it('drops courts the refreshed day no longer has free', () => {
    expect(liveSelection(rules, { start: 1080, minutes: 60, resourceIds: ['k2', 'k3'] })).toEqual({
      start: 1080,
      minutes: 60,
      resourceIds: ['k2'],
    })
  })
})
