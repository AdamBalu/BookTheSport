const NUMERIC = /^\d+$/
const PADDED_DIGITS = 5

// "č. 00317": a numeric customer number zero-padded as drawn; an imported alphanumeric one ("A-1234") as stored.
export const formatCustomerNumber = (customerNumber: string) =>
  NUMERIC.test(customerNumber) ? customerNumber.padStart(PADDED_DIGITS, '0') : customerNumber
