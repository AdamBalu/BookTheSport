import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// Mockup "Adresa rezervací" .field: the label, the segment, the subdomain row, the custom domain, the caption.
export const AddressGroup = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
}))

// The mockup .seg (not .full): only as wide as its two choices.
export const InlineSegment = styled('div')({ alignSelf: 'flex-start' })

// Mockup .row: the subdomain input (at most 260 px) with the base domain beside it, centred on the input.
export const SubdomainRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { flex: '1 1 auto', maxWidth: mockupTokens.console.subdomainMaxWidth },
}))

export const BaseDomain = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  lineHeight: px(tokens.space.buttonHeight),
  color: theme.vars.palette.text.secondary,
  whiteSpace: 'nowrap',
}))
