import { styled } from '@mui/material/styles'

// A file input kept in the tab order and the accessibility tree while its <label> is what the user sees and clicks.
export const HiddenFileInput = styled('input')({
  position: 'absolute',
  width: 1,
  height: 1,
  opacity: 0,
  overflow: 'hidden',
})
