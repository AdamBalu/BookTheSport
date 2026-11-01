/** Design §8.1: "chunks of 10 000 staged rows, each its own transaction". */
const CHUNK_ROWS = 10_000

export interface SeqRange {
  from: number
  to: number
}

/** The ranges of a file's `seq` from `first` to `last`, in order. Pure. */
export const chunkRanges = (first: number, last: number, size: number = CHUNK_ROWS): SeqRange[] => {
  const ranges: SeqRange[] = []
  for (let from = first; from <= last; from += size) ranges.push({ from, to: Math.min(from + size - 1, last) })
  return ranges
}
