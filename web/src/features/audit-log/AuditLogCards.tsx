import { Typography } from '@mui/material'

import { ActionLine, CardHead, CardList, CardRow, CardRowLink, Detail } from './AuditLogView.styles'
import { useAuditRowText } from './useAuditRowText'

import type { ReactNode } from 'react'
import type { AuditLogRowDto } from 'src/api/model'

const Row = ({ to, children }: { to: string | null; children: ReactNode }) =>
  to ? <CardRowLink to={to}>{children}</CardRowLink> : <CardRow>{children}</CardRow>

// G-A1 on a phone: each row a card of the list, the whole of it the link.
export const AuditLogCards = ({ rows, busy }: { rows: readonly AuditLogRowDto[]; busy: boolean }) => {
  const textOf = useAuditRowText()
  return (
    <CardList aria-busy={busy}>
      {rows.map((row) => {
        const { time, actor, action, Icon, detail, object, to } = textOf(row)
        return (
          <Row key={row.id} to={to}>
            <CardHead>
              <Detail variant="caption">{time}</Detail>
              <Typography variant="caption">{actor}</Typography>
            </CardHead>
            <ActionLine>
              <Icon />
              <Typography variant="subtitle1" component="p">
                {action}
              </Typography>
            </ActionLine>
            {detail && (
              <Detail variant="caption" component="p">
                {detail}
              </Detail>
            )}
            <Typography variant="caption" component="p">
              {object.text}
            </Typography>
          </Row>
        )
      })}
    </CardList>
  )
}
