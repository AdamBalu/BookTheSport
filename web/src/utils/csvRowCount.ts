const QUOTE = 34
const LINE_FEED = 10

// The file's records: its line ends outside quotes, less the header. A quoted cell may hold a line break.
export const csvRowCount = (text: string) => {
  let quoted = false
  let lines = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code === QUOTE) quoted = !quoted
    else if (code === LINE_FEED && !quoted) lines += 1
  }
  return Math.max(0, lines - 1)
}
