import { useState } from 'react'

import type { DragEvent } from 'react'

// A drop target for files from the desktop: `dragging` while a file hovers it, the first dropped file is taken.
export const useFileDrop = (onFile: (file: File) => void) => {
  const [dragging, setDragging] = useState(false)
  const take = (files: FileList | null) => {
    const file = files?.[0]
    if (file) onFile(file)
  }
  return {
    dragging,
    take,
    dropProps: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(true)
      },
      onDragLeave: () => {
        setDragging(false)
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault()
        setDragging(false)
        take(event.dataTransfer.files)
      },
    },
  }
}
