type Inline = { kind: 'text' | 'strong' | 'code'; text: string }

export type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: ListItem[] }
  | { kind: 'table'; header: string[]; rows: string[][] }

type ListItem = { task: boolean; blocks: Block[] }

const HEADING = /^(#{1,6})\s+(.*)$/
const ITEM = /^([-*]|\d+\.)\s+(.*)$/
const TABLE_SEPARATOR = /^\|[\s:|-]+\|$/
const TASK = /^\[[ xX]\]\s+/
const BULLET_INDENT = 2

const isBlank = (line: string) => line.trim() === ''
const indentOf = (line: string) => line.length - line.trimStart().length
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())
const isOrdered = (marker: string) => /\d/.test(marker)

// The subset docs/testing-guide.md uses: headings, paragraphs, nested bullet/ordered/task lists, tables, and
// **strong** and `code` inline. Everything else reads as plain text.
const parseBlocks = (lines: string[]): Block[] => {
  const at = (index: number) => lines[index] ?? ''
  const isTableStart = (index: number) => at(index).startsWith('|') && TABLE_SEPARATOR.test(at(index + 1).trim())
  const startsBlock = (index: number) => HEADING.test(at(index)) || ITEM.test(at(index)) || isTableStart(index)
  const blocks: Block[] = []
  let index = 0

  const parseList = (ordered: boolean): ListItem[] => {
    const items: ListItem[] = []
    for (let match = ITEM.exec(at(index)); match; match = ITEM.exec(at(index))) {
      const marker = match[1] ?? ''
      if (isOrdered(marker) !== ordered) break
      const contentIndent = ordered ? marker.length + 1 : BULLET_INDENT
      const first = match[2] ?? ''
      const body = [first.replace(TASK, '')]
      index += 1
      while (index < lines.length) {
        let next = index
        while (next < lines.length && isBlank(at(next))) next += 1
        if (next >= lines.length || indentOf(at(next)) < contentIndent) break
        body.push(...lines.slice(index, next).map(() => ''), at(next).slice(contentIndent))
        index = next + 1
      }
      items.push({ task: TASK.test(first), blocks: parseBlocks(body) })
      let next = index
      while (next < lines.length && isBlank(at(next))) next += 1
      const following = ITEM.exec(at(next))
      if (!following || isOrdered(following[1] ?? '') !== ordered) break
      index = next
    }
    return items
  }

  while (index < lines.length) {
    const line = at(index)
    const heading = HEADING.exec(line)
    const item = ITEM.exec(line)
    if (isBlank(line)) {
      index += 1
    } else if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' })
      index += 1
    } else if (isTableStart(index)) {
      const header = cells(line)
      const rows: string[][] = []
      index += 2
      while (at(index).trim().startsWith('|')) {
        rows.push(cells(at(index)))
        index += 1
      }
      blocks.push({ kind: 'table', header, rows })
    } else if (item) {
      const ordered = isOrdered(item[1] ?? '')
      blocks.push({ kind: 'list', ordered, items: parseList(ordered) })
    } else {
      const text = [line.trim()]
      index += 1
      while (index < lines.length && !isBlank(at(index)) && !startsBlock(index)) {
        text.push(at(index).trim())
        index += 1
      }
      blocks.push({ kind: 'paragraph', text: text.join(' ') })
    }
  }
  return blocks
}

export const parseMarkdown = (source: string) => parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'))

export const parseInline = (text: string): Inline[] =>
  text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .filter((part) => part !== '')
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1)
        return { kind: 'code', text: part.slice(1, -1) }
      if (part.startsWith('**') && part.endsWith('**') && part.length > 3)
        return { kind: 'strong', text: part.slice(2, -2) }
      return { kind: 'text', text: part }
    })
