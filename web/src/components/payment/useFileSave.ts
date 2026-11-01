import { useState } from 'react'

import { downloadFile } from 'src/utils/downloadFile'

// A signed-in download a button waits on: true while the file comes, the failure handed back to the caller.
export const useFileSave = (onFailed: (error: unknown) => void) => {
  const [saving, setSaving] = useState(false)
  const save = async (path: string, filename: string) => {
    setSaving(true)
    try {
      await downloadFile(path, filename)
    } catch (error) {
      onFailed(error)
    } finally {
      setSaving(false)
    }
  }
  return { saving, save }
}
