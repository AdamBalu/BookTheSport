import { useId } from 'react'

import { tokens } from 'src/app/tokens'

import { Ball, BallAcross, BallArc, Dot, LoaderSvg, RacketSwing } from './Loader.styles'
import { useLoaderVariant } from './useLoaderVariant'

export type LoaderSize = keyof typeof tokens.loader

const HEAD = { cx: 15, cy: 22, rx: 9.5, ry: 13 }
const FINE_STRINGS = { across: [14, 18, 22, 26, 30], along: [9, 13, 17, 21], opacity: 0.5 }
const BOLD_STRINGS = { across: [17.5, 26.5], along: [11.5, 18.5], opacity: 0.8 }
const DOTS_X = [36, 60, 84]
const DOTS_Y = 30

type RacketProps = { size: LoaderSize; clipId: string }

const Racket = ({ size, clipId }: RacketProps) => {
  const { head, handle, string } = tokens.loader[size]
  const { across, along, opacity } = size === 'page' ? FINE_STRINGS : BOLD_STRINGS
  return (
    <>
      <g clipPath={`url(#${clipId})`} stroke="currentColor" strokeWidth={string} opacity={opacity}>
        {along.map((x) => (
          <line key={x} x1={x} x2={x} y1={HEAD.cy - HEAD.ry} y2={HEAD.cy + HEAD.ry} />
        ))}
        {across.map((y) => (
          <line key={y} x1={HEAD.cx - HEAD.rx} x2={HEAD.cx + HEAD.rx} y1={y} y2={y} />
        ))}
      </g>
      <ellipse {...HEAD} fill="none" stroke="currentColor" strokeWidth={head} />
      <path d="M15 35 V41 M15 41 L13 57" fill="none" stroke="currentColor" strokeWidth={handle} strokeLinecap="round" />
    </>
  )
}

// The app's one loading indicator (design language 5.5), decorative: its owner carries the status or aria-busy. A ball
// rallying between two rackets, or a neutral wave of dots, as useLoaderVariant decides; only transforms animate.
export const Loader = ({ size = 'page' }: { size?: LoaderSize }) => {
  const clipId = useId()
  const variant = useLoaderVariant()
  const { width, height, ball, dot } = tokens.loader[size]
  return (
    <LoaderSvg viewBox="0 0 120 60" width={width} height={height} aria-hidden data-loader={variant}>
      {variant === 'rally' ? (
        <>
          <defs>
            <clipPath id={clipId}>
              <ellipse {...HEAD} />
            </clipPath>
          </defs>
          <RacketSwing>
            <Racket size={size} clipId={clipId} />
          </RacketSwing>
          <g transform="translate(120 0) scale(-1 1)">
            <RacketSwing answering>
              <Racket size={size} clipId={clipId} />
            </RacketSwing>
          </g>
          <g transform={`translate(0 ${String(HEAD.cy)})`}>
            <BallAcross>
              <BallArc>
                <Ball rx={ball} ry={ball} />
              </BallArc>
            </BallAcross>
          </g>
        </>
      ) : (
        DOTS_X.map((x, step) => <Dot key={x} step={step} cx={x} cy={DOTS_Y} r={dot} />)
      )}
    </LoaderSvg>
  )
}
