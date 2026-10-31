/**
 * A document's file name. A centre's number pattern may hold `/` (number-pattern.ts), which would end a path or split a
 * header value, so anything but letters, digits, `.`, `_` and `-` becomes `-`, and no run of dots survives. Pure.
 */
export const documentFileName = (number: string): string =>
  `${number.replace(/[^A-Za-z0-9._-]/g, '-').replace(/\.{2,}/g, '.')}.pdf`
