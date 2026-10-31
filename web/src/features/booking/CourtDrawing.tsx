import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

const { courtMap, space } = mockupTokens

// Coordinates on half pixels for the 1 px lines, whole for the net's 2 px, so the drawing stays crisp at its 32 px height.
const Drawing = styled('svg')(({ theme }) => ({
  display: 'block',
  height: '100%',
  aspectRatio: courtMap.plan.aspect,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: space.hairline,
  '& *': { vectorEffect: 'non-scaling-stroke' },
  '& rect': { fill: theme.vars.palette.courtSurface.face },
  '& .net': { strokeWidth: courtMap.plan.netStroke },
  '& circle': { fill: 'currentColor', stroke: 'none' },
}))

// Hoisted: one element for every tile, so twelve courts or more cost nothing on a render.
const DRAWING = (
  <Drawing viewBox="0 0 64 32" aria-hidden focusable="false">
    <rect x="6.5" y="4.5" width="51" height="22" rx="1" />
    <path d="M18.5 4.5v22M45.5 4.5v22M18.5 15.5h27" />
    <path className="net" d="M32 2v27" />
    <circle cx="32" cy="2.5" r="1.5" />
    <circle cx="32" cy="28.5" r="1.5" />
  </Drawing>
)

// Mockup #i-court-plan: a court from above, net with posts and service lines, in the surface's lines; the same for every
// sport, as an activity carries nothing that tells its sport.
export const CourtDrawing = () => DRAWING
