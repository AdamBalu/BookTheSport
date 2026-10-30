import { z } from 'zod'

// Vertical tab and form feed (pasted from word processors) become line breaks; every other control character but
// tab, line feed and carriage return (C0 and DEL) is refused, as the api does.
const FORM_FEEDS = /[\v\f]/g
const ALLOWED_CONTROLS = new Set(['\t', '\n', '\r'])
const FIRST_PRINTABLE = 0x20
const DELETE = 0x7f

const hasControlCharacter = (text: string) =>
  Array.from({ length: text.length }, (_, index) => text.charAt(index)).some((char) => {
    const code = char.charCodeAt(0)
    return (code < FIRST_PRINTABLE && !ALLOWED_CONTROLS.has(char)) || code === DELETE
  })

const foldFormFeeds = (text: string) => text.replace(FORM_FEEDS, '\n')

export const plainText = (max: number) =>
  z
    .string()
    .transform(foldFormFeeds)
    .pipe(
      z
        .string()
        .max(max, 'validation.tooLong')
        .refine((text) => !hasControlCharacter(text), 'validation.controlCharacters'),
    )

// A name measured as the api stores it (NFC, trimmed): plain text of the generated length, not blank.
export const plainName = (max: number) =>
  z
    .string()
    .transform((name) => name.normalize('NFC').trim())
    .pipe(plainText(max).refine((name) => name !== '', 'validation.required'))
