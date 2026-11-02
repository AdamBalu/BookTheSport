import { Check, MarkFill, MarkRing, MarkRoot, MarkTrack } from './SuccessMark.styles'

type SuccessMarkProps = {
  play: boolean
  // The size of a page's state badge, where the page has more to show under it than a figure.
  compact?: boolean
  testId: string
}

// The one success (design language 5.2.1): a tint, the accent filling it from the centre, the check drawing itself, one
// ring leaving. Without `play` it is simply the finished mark.
export const SuccessMark = ({ play, compact = false, testId }: SuccessMarkProps) => (
  <MarkRoot play={play} compact={compact} aria-hidden data-testid={testId} data-moment={play ? 'play' : 'still'}>
    {play && <MarkRing />}
    {play && <MarkTrack />}
    <MarkFill play={play} />
    <Check play={play} viewBox="0 0 88 88" fill="none">
      <path d="M27 45.5 39 57.5 62 32" pathLength={1} />
    </Check>
  </MarkRoot>
)
