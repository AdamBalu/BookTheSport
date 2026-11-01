import type { HoldingAllowanceDto, HoldingPassDto } from 'src/api/model'

// What a void reads and writes, and how its dialog names the holding ("Mix 8 · 7 z 8 vstupů").
export type VoidTarget = { kind: 'pass' | 'voucher' | 'membership'; id: string; line: string }

// Which of the section's dialogs is open, and on what.
export type HoldingDialog =
  | { kind: 'draw'; pass: HoldingPassDto; allowance: HoldingAllowanceDto }
  | { kind: 'adjust'; pass: HoldingPassDto }
  | { kind: 'void'; target: VoidTarget }
