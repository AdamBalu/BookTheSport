// What a click on the X does: save again, return to the field, or reload the page.
type FieldSaveAction = 'retry' | 'fix' | 'reload'

export type FieldSaveError = { message: string; action: FieldSaveAction }

export type FieldSaveState =
  { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; error: FieldSaveError }

export const IDLE: FieldSaveState = { state: 'idle' }

// A click on the X: save again, return to the field, or load the page again (a concurrent change).
export const runFieldSaveAction = (status: FieldSaveState, { retry, fix }: { retry: () => void; fix: () => void }) => {
  if (status.state !== 'error') return
  if (status.error.action === 'retry') retry()
  else if (status.error.action === 'fix') fix()
  else window.location.reload()
}
