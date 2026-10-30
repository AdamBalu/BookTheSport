import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { AdminNote } from 'src/components/AdminNote'

const { space, hoursEditor } = mockupTokens

// Mockup .row.wrap: the card title (with the "Nadcházející" badge) growing, then "Platí od" and its 164 px field.
export const TitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > h2': { flex: 1, display: 'flex', alignItems: 'center', gap: theme.spacing(layout.gap) },
}))

export const ValidFrom = styled('div')({ width: hoursEditor.validFromWidth })

export const VersionNote = styled(AdminNote)({ alignItems: 'center', '& > p': { flex: 1, margin: 0 } })

// Mockup .row: "Vlastní otevírací doba" with its caption, the switch at the end.
export const SwitchRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > div': { flex: 1, minWidth: 0 },
}))

export const Days = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .ad-off: the centre's week shown muted under a court that follows it; the block fades as one, so its
// disabled controls keep their full colours inside it.
export const FollowedDays = styled(Days)(({ theme }) => ({
  opacity: space.disabledOpacity,
  '& .MuiInputBase-root.Mui-disabled, & .MuiSwitch-switchBase.Mui-disabled + .MuiSwitch-track': { opacity: 1 },
  '& .MuiSwitch-switchBase.Mui-disabled.Mui-checked + .MuiSwitch-track': { opacity: 1 },
  '& input.Mui-disabled': { WebkitTextFillColor: theme.vars.palette.text.primary },
}))
