import { Tooltip } from '@mui/material'
import { styled } from '@mui/material/styles'

import { trackHover } from 'src/app/motion'
import { mockupTokens } from 'src/app/tokens'

import type { ReactNode } from 'react'

const { space } = mockupTokens

const Attributes = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  gap: theme.spacing(1),
  marginLeft: theme.spacing(3),
  flex: '0 0 auto',
}))

const Attribute = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: space.attributeBox,
  height: space.attributeBox,
  borderRadius: space.attributeRadius,
  color: theme.vars.palette.text.secondary,
  cursor: 'help',
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, color: theme.vars.palette.accentStrong },
  '& svg': { fontSize: space.attributeIcon },
}))

type OptionAttributesProps = { items: readonly { key: string; icon: ReactNode; label: string }[] }

export const OptionAttributes = ({ items }: OptionAttributesProps) => (
  <Attributes>
    {items.map(({ key, icon, label }) => (
      // A tap shows what the icon means on a phone, where a long press is not found (owner 2026-11-11).
      <Tooltip
        key={key}
        title={label}
        placement="top"
        disableInteractive
        enterTouchDelay={0}
        leaveTouchDelay={space.attributeTipMs}
      >
        <Attribute role="img" aria-label={label}>
          {icon}
        </Attribute>
      </Tooltip>
    ))}
  </Attributes>
)
