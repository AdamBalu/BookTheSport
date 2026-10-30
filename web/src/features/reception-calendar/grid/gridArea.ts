import type { CSSProperties } from 'react'

// A place in the grid: column 0 is the first court or day, row 0 the first half hour; the time column and the header
// row come before them.
export const area = (column: number, row: number, rows = 1): CSSProperties => ({
  gridColumn: column + 2,
  gridRow: `${String(row + 2)} / span ${String(rows)}`,
})
