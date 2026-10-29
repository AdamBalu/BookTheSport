import { useState } from 'react'

import type { DragEvent } from 'react'

// A drop target for files from the desktop: `dragging` while a file hovers it, the first dropped file is taken.
// Leaving for one of the target's own children is not leaving (no flicker over the icon or the label text).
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
      onDragLeave: (event: DragEvent) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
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
