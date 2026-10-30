import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Two fields side by side; with `postalCode` the first is the mockup's fixed 132 px postal code beside the town.
export const FieldRow = styled('div', { shouldForwardProp: (prop) => prop !== 'postalCode' })<{ postalCode?: boolean }>(
  ({ theme, postalCode = false }) => ({
    display: 'grid',
    gridTemplateColumns: postalCode
      ? `${px(mockupTokens.editor.postalCodeWidth)} minmax(0, 1fr)`
      : 'repeat(2, minmax(0, 1fr))',
    gap: theme.spacing(layout.gap),
    // The postal code and town read as one address field, so they stop where a single field does.
    ...(postalCode && { [theme.breakpoints.up('xl')]: { maxWidth: mockupTokens.space.fieldMaxWidth } }),
  }),
)
