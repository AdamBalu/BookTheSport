import { useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

// Phones get bottom sheets; from the `sm` breakpoint on, surfaces open as popovers under their trigger.
export const useSheetLayout = () => {
  const theme = useTheme()
  return !useMediaQuery(theme.breakpoints.up('sm'), { noSsr: true })
}
