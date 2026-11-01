import { ButtonBase, type TooltipProps } from '@mui/material'
import { keyframes, styled, type Theme } from '@mui/material/styles'

import { motion, reducedMotionQuery } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { fieldSave, space } = mockupTokens
const ms = (value: number) => `${value.toString()}ms`
const reduced = `@media ${reducedMotionQuery}`

const fadeIn = keyframes`from { opacity: 0; } to { opacity: 1; }`
const fadeOut = keyframes`from { opacity: 1; } to { opacity: 0; }`
const spin = keyframes`to { transform: rotate(360deg); }`
const close = keyframes`from { stroke-dasharray: 25 100; } to { stroke-dasharray: 100 0; }`
const draw = keyframes`to { stroke-dashoffset: 0; }`
const pulse = keyframes`0%, 100% { opacity: 1; } 50% { opacity: 0.4; }`

const turn = ms(motion.enter * fieldSave.turns)
const settled = '&[data-state="saved"], &[data-state="error"]'

export type FieldSavePlace = 'beside' | 'label' | 'cell' | 'after' | 'title'

const beside = { right: '100%', marginRight: fieldSave.bleed }
const labelLine = tokens.type.label.size * tokens.type.label.lineHeight

// Where the status sits around its anchor. beside: left of the control, the X's 44 px target ending at the control.
// label: the same, and in the label's line on a phone, where the row's middle is the caption's text. cell: inside the
// cell at its start, the side a value never reaches, centred or end-aligned. after: past a sentence that flows on.
const places = (theme: Theme) => ({
  beside,
  label: { ...beside, [theme.breakpoints.down('sm')]: { top: labelLine / 2 } },
  cell: { left: 0 },
  after: { left: '100%', marginLeft: fieldSave.bleed },
  title: { right: 0 },
})

// What the status is measured from: its control, which it never moves, stretched over the row so that the status can
// reach the label's line.
export const FieldSaveAnchor = styled('div')({
  position: 'relative',
  alignSelf: 'stretch',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  minWidth: 0,
})

// The anchor of a switch beside text that may run up to it. The status stays out of flow, centred on the switch at every
// width; the row always keeps this clear, so that it never lands on wrapped text and nothing reflows when it shows.
export const FieldSaveSwitchAnchor = styled(FieldSaveAnchor)({ marginLeft: fieldSave.slotWidth })

// A status takes no space (owner, 2026-10-31; the mockup's .fsave is a fixed slot): nothing moves when it shows, and
// the control ends on the row's edge. Saving: a quarter arc turning (shown after the loader delay). Saved: the arc
// closes into the ring in the success colour and the check draws, then all fades out. Error: the same close in the
// danger colour into an X. Only opacity, colour, rotation and stroke drawing animate.
export const Slot = styled('span', { shouldForwardProp: (prop) => prop !== 'place' })<{ place: FieldSavePlace }>(
  ({ theme, place }) => ({
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    ...places(theme)[place],
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: fieldSave.slotWidth,
    height: place === 'title' ? fieldSave.titleHeight : tokens.space.minTarget,
    pointerEvents: 'none',
    color: theme.vars.palette.text.secondary,
    transition: `color ${ms(motion.state)} ${motion.ease}`,
    '&[data-state="saved"]': { color: theme.vars.palette.success.main },
    '&[data-state="error"]': { color: theme.vars.palette.error.main },
    '& svg': {
      width: fieldSave.icon,
      height: fieldSave.icon,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: fieldSave.stroke,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      overflow: 'visible',
      opacity: 0,
    },
    '& .spin': { transformOrigin: '12px 12px', transformBox: 'view-box' },
    '& .ring': { strokeDasharray: '25 100' },
    '& .ok, & .x1, & .x2': { strokeDasharray: '100 100', strokeDashoffset: 100 },
    '&[data-state="saving"] svg': { opacity: 1, animation: `${fadeIn} ${ms(motion.state)} linear both` },
    '&[data-state="saving"] .spin, &[data-state="saved"] .spin, &[data-state="error"] .spin': {
      animation: `${spin} ${turn} linear infinite`,
    },
    [settled]: {
      '& svg': { opacity: 1 },
      '& .ring': { animation: `${close} ${ms(motion.state)} ${motion.ease} forwards` },
    },
    '&[data-state="saved"] .ok, &[data-state="error"] .x1': {
      animation: `${draw} ${ms(motion.enter)} ${motion.ease} forwards`,
    },
    '&[data-state="error"] .x2': {
      animation: `${draw} ${ms(motion.enter)} ${motion.ease} ${ms(motion.stagger)} forwards`,
    },
    '&[data-state="saved"] svg': {
      animation: `${fadeOut} ${ms(motion.exit)} linear ${ms(motion.enter + fieldSave.savedHold)} forwards`,
    },
    [reduced]: {
      '& .spin': { animation: 'none !important' },
      '&[data-state="saving"] .ring': { animation: `${pulse} ${turn} linear infinite` },
      [settled]: { '& .ring': { animation: 'none', strokeDasharray: '100 0' } },
      '&[data-state="saved"] .ok, &[data-state="error"] .x1, &[data-state="error"] .x2': {
        animation: 'none',
        strokeDashoffset: 0,
      },
      '&[data-state="error"] svg': { animation: `${fadeIn} ${ms(motion.state / 2)} linear both` },
      '&[data-state="saved"] svg': {
        animation: `${fadeIn} ${ms(motion.state / 2)} linear both, ${fadeOut} ${ms(motion.exit / 2)} linear ${ms(motion.state / 2 + fieldSave.savedHold)} forwards`,
      },
    },
  }),
)

// The X's button: 28 px wide in the slot, its hit area widened to 44 px; inert unless the slot shows an error.
export const Hit = styled(ButtonBase)(({ theme }) => ({
  position: 'relative',
  width: fieldSave.slotWidth,
  height: '100%',
  borderRadius: space.controlRadius,
  color: 'inherit',
  pointerEvents: 'none',
  transition: `background-color ${ms(motion.state)} ${motion.ease}`,
  '&::before': {
    content: '""',
    position: 'absolute',
    left: -fieldSave.bleed,
    right: -fieldSave.bleed,
    top: '50%',
    height: tokens.space.minTarget,
    transform: 'translateY(-50%)',
  },
  '[data-state="error"] > &': { pointerEvents: 'auto', cursor: 'pointer' },
  '[data-state="error"] > &:hover': { backgroundColor: theme.vars.palette.dangerTint },
  '&.Mui-focusVisible': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}` },
}))

export const TipHint = styled('span')({ display: 'block', fontWeight: tokens.type.body.weight, opacity: 0.8 })

// The tooltip wraps at the mockup's width and sits 6 px above the slot, its right edge on the 44 px target's.
export const tooltipSlotProps: TooltipProps['slotProps'] = {
  tooltip: { sx: { maxWidth: fieldSave.tipWidth } },
  popper: { modifiers: [{ name: 'offset', options: { offset: [fieldSave.bleed, fieldSave.tipGap] } }] },
}
