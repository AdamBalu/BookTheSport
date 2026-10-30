import { Stack } from '@mui/material'
import { styled } from '@mui/material/styles'

// Full-viewport centred column: spinners and full-page messages.
export const FullPageCenter = styled(Stack)(({ theme }) => ({
  minHeight: '100vh',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(2),
}))

// The same column filling a shell's main region below its bars.
export const ShellCenter = styled(Stack)(({ theme }) => ({
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(2),
}))
