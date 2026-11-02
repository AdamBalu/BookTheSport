import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'

import { CourtSurface, SportPreset } from 'src/api/model'

import { SportIcon } from './SportIcon'
import { SURFACE_ICON } from './surfaceIcon'

import type { ReactNode } from 'react'

const drawingOf = (node: ReactNode) => {
  const svg = render(node).container.querySelector('svg')
  expect(svg).not.toBeNull()
  expect(svg).toHaveAttribute('aria-hidden', 'true')
  return svg?.innerHTML ?? ''
}

const presets = Object.values(SportPreset)

describe('SportIcon', () => {
  it('draws each of the 24 presets differently', () => {
    const drawings = presets.map((preset) => drawingOf(<SportIcon preset={preset} />))
    expect(drawings).toHaveLength(24)
    expect(new Set(drawings).size).toBe(24)
    expect(drawings.every((drawing) => drawing.length > 0)).toBe(true)
  })

  it('draws a custom sport as the generic icon, unlike any preset', () => {
    const generic = drawingOf(<SportIcon preset={null} />)
    expect(generic.length).toBeGreaterThan(0)
    expect(presets.map((preset) => drawingOf(<SportIcon preset={preset} />))).not.toContain(generic)
  })

  it('leans the four racket drawings and leaves the shuttlecock upright', () => {
    const lean = 'rotate(-35 12 12)'
    for (const preset of [SportPreset.squash, SportPreset.tennis, SportPreset.padel, SportPreset.table_tennis]) {
      expect(drawingOf(<SportIcon preset={preset} />)).toContain(lean)
    }
    expect(drawingOf(<SportIcon preset={SportPreset.badminton} />)).not.toContain(lean)
  })

  it('passes svg props through', () => {
    const { container } = render(<SportIcon preset={SportPreset.squash} data-testid="squash" color="disabled" />)
    expect(container.querySelector('svg')).toHaveAttribute('data-testid', 'squash')
  })
})

describe('SURFACE_ICON', () => {
  it('gives each of the eight surfaces its own drawing', () => {
    const surfaces = Object.values(CourtSurface)
    const drawings = surfaces.map((surface) => drawingOf(SURFACE_ICON[surface]))
    expect(surfaces).toHaveLength(8)
    expect(new Set(drawings).size).toBe(8)
  })
})
