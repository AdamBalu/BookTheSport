type Page = { pageNumber: number; pageCount: number }

// What useInfiniteQuery asks for after a page of the api's paged envelope.
export const nextPageOf = ({ pageNumber, pageCount }: Page) => (pageNumber + 1 < pageCount ? pageNumber + 1 : undefined)

// A row inserted between two pages shifts the offset by one, so a page may repeat a row.
export const distinctPaged = <T>(pages: readonly (readonly T[])[], keyOf: (row: T) => string) => [
  ...new Map(pages.flat().map((row) => [keyOf(row), row])).values(),
]
