/**
 * The tool refused, for a reason the operator can act on. A message names ids and counts, never a value of a person: the
 * console holds no personal data (data migration design §6).
 */
export class ImportRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}
