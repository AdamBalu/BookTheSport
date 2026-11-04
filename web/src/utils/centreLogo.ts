// A logo at least this many times as wide as tall carries the centre's name in its lettering.
const WORDMARK_RATIO = 3

// Past this many characters a name beside the logo takes the label size, so two lines hold it at 375 px.
const LONG_NAME_CHARS = 20

export const isWordmark = ({ width, height }: { width: number; height: number }) => width >= height * WORDMARK_RATIO

export const isLongName = (name: string) => name.length > LONG_NAME_CHARS
