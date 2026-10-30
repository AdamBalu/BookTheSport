import { useState } from 'react'

// A dialog that adds (item null) or edits one item; the item stays while the dialog fades out, so its content does
// not switch to the add state on the way.
export const useItemDialog = <T>() => {
  const [state, setState] = useState<{ open: boolean; item: T | null }>({ open: false, item: null })
  return {
    open: state.open,
    item: state.item,
    show: (item: T | null) => {
      setState({ open: true, item })
    },
    close: () => {
      setState((current) => ({ ...current, open: false }))
    },
  }
}
