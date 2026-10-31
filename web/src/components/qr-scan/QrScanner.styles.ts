import { Card } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { checkIn: ck } = mockupTokens

const frameHeight = (theme: Theme) => ({
  height: ck.scanHeightPhone,
  [theme.breakpoints.up(ck.twoColumns)]: { height: ck.scanHeight },
})

const shade = `0 0 0 ${px(ck.scanSpread)} ${ck.scanShade}`

// Mockup .scan.rc-scan: the dark picture under its frame; a hit (.chk-hit) draws the frame in the accent.
export const Frame = styled('div')(({ theme }) => ({
  ...frameHeight(theme),
  position: 'relative',
  overflow: 'hidden',
  borderRadius: tokens.space.radiusContainer,
  backgroundColor: ck.scanBackground,
  '& > video': { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' },
  '&::before': {
    content: '""',
    position: 'absolute',
    zIndex: 1,
    inset: `${px(ck.scanInsetY)} ${px(ck.scanInsetX)}`,
    borderRadius: ck.scanFrameRadius,
    boxShadow: `${shade}, inset 0 0 0 ${px(ck.scanFrameLine)} ${ck.scanFrame}`,
  },
  '&[data-hit="true"]::before': {
    boxShadow: `${shade}, inset 0 0 0 ${px(ck.scanFrameLineHit)} ${theme.vars.palette.primary.main}`,
  },
  '&[hidden]': { display: 'none' },
}))

// Mockup .chk-mark: the check over the frame after a hit.
export const HitMark = styled('span')(({ theme }) => ({
  position: 'absolute',
  zIndex: 2,
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: ck.hitMark,
  height: ck.hitMark,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: theme.vars.palette.primary.main,
  color: theme.vars.palette.primary.contrastText,
}))

// Mockup .card.empty.chk-cam: a camera state in the place of the picture; the search below keeps working.
export const CameraCard = styled(Card)(({ theme }) => ({
  ...frameHeight(theme),
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: theme.spacing(5),
  textAlign: 'center',
}))

export const CameraBody = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  margin: 0,
  maxWidth: ck.cameraBody,
}))

export const Caption = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  margin: 0,
  textAlign: 'center',
}))
