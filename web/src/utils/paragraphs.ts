// A centre's plain text (XC-19): paragraphs are separated by blank lines; single line breaks stay inside one.
export const paragraphs = (text: string) =>
  text
    .split(/\n[^\S\n]*\n/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
