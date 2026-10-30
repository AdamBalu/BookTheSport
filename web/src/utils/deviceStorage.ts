// Per-device conveniences in localStorage (a remembered choice); storage may be missing or blocked, so a read falls
// back to null and a write is dropped.
export const readDevice = (key: string) => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export const writeDevice = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Nothing depends on it: the screen opens with its default instead.
  }
}
