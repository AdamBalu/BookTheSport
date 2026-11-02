import { Check, MarkFill, MarkRing, MarkRoot, MarkTrack } from './TopUpDone.styles'

// The top-up's check (G-KC2): a tint, the accent filling it from the centre, the check drawing itself, one ring leaving.
// Without `play` it is simply the finished mark.
export const TopUpMark = ({ play }: { play: boolean }) => (
  <MarkRoot play={play} aria-hidden data-testid="top-up-mark" data-moment={play ? 'play' : 'still'}>
    {play && <MarkRing />}
    {play && <MarkTrack />}
    <MarkFill play={play} />
    <Check play={play} viewBox="0 0 88 88" fill="none">
      <path d="M27 45.5 39 57.5 62 32" pathLength={1} />
    </Check>
  </MarkRoot>
)
