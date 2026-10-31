/** The entries of a `keyRef:base64` list, comma separated. A base64 key holds no `:`. */
export const paymentKeyEntries = (list: string): [keyRef: string, key: string][] =>
  list.split(',').map((entry) => {
    const separator = entry.indexOf(':')
    return [entry.slice(0, Math.max(separator, 0)), entry.slice(separator + 1)]
  })
