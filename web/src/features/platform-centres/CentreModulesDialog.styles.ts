import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CaptionNote } from 'src/components/CaptionNote'
import { FieldSaveSwitchAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { ListRow } from 'src/components/ListSurface.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

const { space } = mockupTokens
const targetOverhang = px(-(tokens.space.minTarget - space.switchHeight) / 2)

// Mockup .list .item with align-items:flex-start: a caption grows the row down, the switch stays by the name.
export const ModuleRowFrame = styled(ListRow)(({ theme }) => ({
  alignItems: 'flex-start',
  padding: theme.spacing(7, layout.card / 2, 7, layout.card),
}))

// The switch's 44 px target reaches past the row's first line; its drawn track starts level with the name.
export const ModuleSwitchAnchor = styled(FieldSaveSwitchAnchor)({
  marginTop: targetOverhang,
  marginBottom: targetOverhang,
})

// Mockup .toggle with aria-disabled: faded and refusing, yet focusable, so its reason can be read. Focus lifts the fade
// to keep the ring at full contrast.
export const LockedSwitch = styled(ToggleSwitch)({
  opacity: space.disabledOpacity,
  '&:has(.Mui-focusVisible)': { opacity: 1 },
  '& .MuiSwitch-input': { cursor: 'not-allowed' },
})

// Mockup "Vypnuto, ale": the caption led by its warning icon, wrapping beside it.
export const LiveWhileOff = styled(CaptionNote)(({ theme }) => ({
  alignItems: 'flex-start',
  gap: theme.spacing(3),
  '& > svg': { width: space.checkIcon, height: space.checkIcon, color: theme.vars.palette.warning.main },
}))

export const Refusal = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.error.main,
}))
