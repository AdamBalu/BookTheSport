import { type CSSObject, styled } from '@mui/material/styles'

// Kept in the accessibility tree, never painted.
export const visuallyHidden: CSSObject = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
}

// A text for screen readers only (a table's unlabelled action column).
export const HiddenText = styled('span')(visuallyHidden)
