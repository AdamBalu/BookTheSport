/** What a desk read or write of an entry came to (centre modules design §6.2, §6.3). */
export enum EntryOutcomeEnum {
  ENTERED = 'entered',
  CHOOSE = 'choose',
  ALREADY_TODAY = 'already_today',
  NOTHING = 'nothing',
  UNDONE = 'undone',
}

export enum EntryOptionKindEnum {
  PASS = 'pass',
  MEMBERSHIP = 'membership',
}

/** How the desk reached the customer: a scanned code or a name picked by hand. */
export enum EntryViaEnum {
  SCAN = 'scan',
  MANUAL = 'manual',
}

/** The document findings of check-in, as a note that never blocks an entry (design §2, decision 15). */
export enum EntryNoteKindEnum {
  DOCUMENT_VALID = 'document_valid',
  DOCUMENT_EXPIRED = 'document_expired',
  DOCUMENT_UNVERIFIED = 'document_unverified',
}

/** Why an entry can't be undone: `details` of 409 `ENTRY_NOT_UNDOABLE`. */
export enum EntryUndoRefusalEnum {
  DAY_OVER = 'day_over',
  UNDONE = 'undone',
}
