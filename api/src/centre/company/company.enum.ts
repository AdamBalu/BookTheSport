/** The legal seat's country, which decides how long a document is kept (payments design §2.13). */
export enum CountryEnum {
  CZ = 'CZ',
  SK = 'SK',
}

export enum BillingDocumentKindEnum {
  RECEIPT = 'receipt',
  INVOICE = 'invoice',
  CREDIT_NOTE = 'credit_note',
}
