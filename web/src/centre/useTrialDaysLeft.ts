import { useCentre } from './useCentre'

const DAY_MS = 24 * 60 * 60 * 1000

// Whole days until the trial centre and its data are deleted; null for a real centre. A part of a day counts as a day.
export const useTrialDaysLeft = (): number | null => {
  const { trial } = useCentre()
  if (!trial) return null
  return Math.max(0, Math.ceil((Date.parse(trial.expiresAt) - Date.now()) / DAY_MS))
}
