// The payment gateway's routes (payments design §4).
export const PAYMENT_GATEWAY_TAG = 'payment-gateway'
export const PAYMENT_GATEWAY_PATH = 'payment-gateway'
export const GATEWAY_MODE_PATH = 'mode'
export const GATEWAY_MODE_PREVIEW_PATH = 'mode/preview'
export const GATEWAY_TEST_PATH = 'test'
/** Where a centre's merchant sends its notifications (§5.2), under the browser-facing api prefix. */
export const COMGATE_NOTIFY_PATH = 'payments/comgate/notify'

// The desk's money routes (payments design §4). The fixed segments come before `:paymentId` in the controller (plan P17).
export const PAYMENTS_TAG = 'payments'
export const RECEPTION_PAYMENTS_PATH = 'reception/payments'
export const PAYMENT_DUE_PATH = 'due'
export const PAYMENT_PREVIEW_PATH = 'preview'
export const OPEN_ITEMS_PATH = 'open-items'
export const PAYMENT_INVOICE_PATH = 'invoice'
export const REFUND_PREVIEW_PATH = 'preview'
export const DUE_PARTS_PATH = 'due-parts'
export const WRITE_OFF_PATH = 'write-off'

// A sale at the desk (passes design §8.3).
export const RECEPTION_PRODUCT_SALES_PATH = 'reception/product-sales'

// Voiding a holding (passes design §7).
export const RECEPTION_PATH = 'reception'
export const PASS_VOID_PATH = 'passes/:passId/void'
export const VOUCHER_VOID_PATH = 'vouchers/:voucherId/void'
export const MEMBERSHIP_VOID_PATH = 'memberships/:membershipId/void'
export const VOID_PREVIEW_PATH = 'preview'
export const VOID_IMPORTED_PATH = 'imported'

// Credit (credit design §4). The customer's wallet, and the same account as the reception reads it.
export const CREDIT_TAG = 'credit'
export const WALLET_PATH = 'me/wallet'
export const WALLET_ENTRIES_PATH = 'entries'
export const WALLET_TOP_UPS_PATH = 'top-ups'
export const CREDIT_CUSTOMER_PARAM = 'customerId'
export const CUSTOMER_CREDIT_PATH = `:${CREDIT_CUSTOMER_PARAM}/credit`
export const CUSTOMER_PAYMENTS_PATH = `:${CREDIT_CUSTOMER_PARAM}/payments`
export const CUSTOMER_CREDIT_ENTRIES_PATH = `${CUSTOMER_CREDIT_PATH}/entries`
export const RECEPTION_CUSTOMERS_PATH = 'reception/customers'
export const CREDIT_TOP_UPS_PATH = `${CUSTOMER_CREDIT_PATH}/top-ups`
export const CUSTOMER_CREDIT_RESTORE_PATH = `${CUSTOMER_CREDIT_PATH}/restore-expired`
export const CREDIT_PAYOUTS_PATH = `${CUSTOMER_CREDIT_PATH}/payouts`
export const ORDER_CREDIT_SPEND_PATH = 'orders/:orderId/credit-spend'
export const DEBTS_CREDIT_SPEND_PATH = 'debts/credit-spend'

// Online payments (payments design §4).
export const PAY_ORDERS_PATH = 'bookings/orders'
export const ORDER_PAY_PATH = 'pay'
export const MY_PAYMENTS_PATH = 'me/payments'
export const ME_PATH = 'me'
export const MY_PRODUCT_ORDERS_PATH = 'product-orders'
export const MY_SHOP_PATH = 'products'
export const MY_DESK_SHOP_PATH = 'products/at-desk'
export const MY_ORDER_PAYMENTS_PATH = 'orders/:orderId/payments'
export const MY_DEBT_PAYMENTS_PATH = 'debts/payments'
export const PAYMENT_REFRESH_PATH = 'refresh'
export const PAYMENT_CANCEL_PATH = 'cancel'
/** The web's page the gateway sends the customer back to. It carries no authority: it reads our api, signed in. */
export const PAYMENT_RETURN_PATH = 'payment/return'

// Refunds (payments design §4).
export const PAYMENTS_PATH = 'payments'
export const PAYMENT_REFUNDS_PATH = 'refunds'
export const REFUNDS_PATH = 'refunds'
export const REFUND_RESOLVE_PATH = 'resolve'

// The two PDF downloads (payments design §4).
export const BILLING_DOCUMENTS_PATH = 'billing-documents'
export const RECEPTION_BILLING_DOCUMENTS_PATH = 'reception/billing-documents'
export const BILLING_DOCUMENT_PDF_PATH = 'pdf'
/** The documents the old system issued (data migration design §3.3 stage F): the customer's, under `ME_PATH`. */
export const MY_IMPORTED_DOCUMENTS_PATH = `${BILLING_DOCUMENTS_PATH}/imported`
/** The same list on the card, under `CUSTOMERS_TAG`. */
export const CUSTOMER_IMPORTED_DOCUMENTS_PATH = `:${CREDIT_CUSTOMER_PARAM}/${MY_IMPORTED_DOCUMENTS_PATH}`

// The daily summary (payments design §2.14), under `RECEPTION_PAYMENTS_PATH`.
export const DAILY_PATH = 'daily'
export const DAILY_EXPORT_PATH = 'daily/export'
