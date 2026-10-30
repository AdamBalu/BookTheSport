import { Typography } from '@mui/material'

import { TableFrame } from 'src/components/DataTable.styles'

import { CopyCode } from './CopyCode'
import { type Block, parseInline } from './guide.markdown'
import { Article, GuideList, GuideTable, InlineCode, TaskBox } from './TestGuide.styles'

const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6'] as const
const HEADING_VARIANTS = ['h1', 'h2', 'subtitle1'] as const

const Inline = ({ text, copyable = false }: { text: string; copyable?: boolean }) =>
  parseInline(text).map((part, index) => {
    if (part.kind === 'strong') return <strong key={index}>{part.text}</strong>
    if (part.kind === 'code') {
      return copyable ? <CopyCode key={index} value={part.text} /> : <InlineCode key={index}>{part.text}</InlineCode>
    }
    return part.text
  })

const BlockView = ({ block }: { block: Block }) => {
  switch (block.kind) {
    case 'heading':
      return (
        <Typography
          component={HEADING_TAGS[block.level - 1] ?? 'h6'}
          variant={HEADING_VARIANTS[block.level - 1] ?? 'subtitle1'}
        >
          <Inline text={block.text} />
        </Typography>
      )
    case 'paragraph':
      return (
        <Typography>
          <Inline text={block.text} />
        </Typography>
      )
    case 'table':
      return (
        <TableFrame>
          <GuideTable>
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  <th key={index}>
                    <Inline text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index}>
                      <Inline text={cell} copyable />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </GuideTable>
        </TableFrame>
      )
    case 'list':
      return (
        <GuideList as={block.ordered ? 'ol' : 'ul'}>
          {block.items.map((item, index) => (
            <li key={index} className={item.task ? 'task' : undefined}>
              {item.task && <TaskBox aria-hidden />}
              <div>
                {item.blocks.map((child, childIndex) => (
                  <BlockView key={childIndex} block={child} />
                ))}
              </div>
            </li>
          ))}
        </GuideList>
      )
  }
}

export const GuideMarkdown = ({ blocks }: { blocks: Block[] }) => (
  <Article>
    {blocks.map((block, index) => (
      <BlockView key={index} block={block} />
    ))}
  </Article>
)
