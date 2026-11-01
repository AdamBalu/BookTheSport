type LanguageKey = 'cs' | 'en'

interface BillingPdfCopy {
  title: Readonly<Record<'receipt' | 'invoice' | 'credit_note', string>>
  seller: string
  buyer: string
  details: string
  companyId: string
  vatId: string
  notVatPayer: string
  issued: string
  paid: string
  place: string
  reception: string
  mode: string
  testMode: string
  refersTo: string
  returned: string
  reason: string
  paymentDate: string
  gatewayAccepted: string
  item: string
  vat: string
  price: string
  vatRate: string
  vatBase: string
  vatAmount: string
  gross: string
  subtotal: string
  rounding: string
  total: string
  tendered: string
  change: string
  settled: string
  remaining: string
  watermark: string
  page: (page: number, pages: number) => string
  fallbackLine: string
  fee: Readonly<Record<string, string>>
  creditPayoutLine: string
  creditTopUpLine: string
  /** How a payment was made ("Zaplaceno: hotově"). */
  tender: Readonly<Record<string, string>>
  /** Where a refund went ("Vráceno: na kredit"). */
  refundTo: Readonly<Record<string, string>>
  refundReason: Readonly<Record<string, string>>
}

/** Frames G-P8. Every position on content is unverified law (payments design §17): a correction is a new template version. */
export const BILLING_PDF_COPY: Readonly<Record<LanguageKey, BillingPdfCopy>> = {
  cs: {
    title: { receipt: 'Doklad o platbě', invoice: 'Faktura', credit_note: 'Opravný doklad' },
    seller: 'Prodávající',
    buyer: 'Odběratel',
    details: 'Údaje o dokladu',
    companyId: 'IČO',
    vatId: 'DIČ',
    notVatPayer: 'Neplátce DPH',
    issued: 'Vystaveno',
    paid: 'Zaplaceno',
    place: 'Místo',
    reception: 'recepce',
    mode: 'Režim',
    testMode: 'testovací',
    refersTo: 'K dokladu',
    returned: 'Vráceno',
    reason: 'Důvod',
    paymentDate: 'Datum platby',
    gatewayAccepted: 'platební brána přijala žádost o vrácení',
    item: 'Položka',
    vat: 'DPH',
    price: 'Cena',
    vatRate: 'Sazba DPH',
    vatBase: 'Základ DPH',
    vatAmount: 'DPH',
    gross: 'Celkem',
    subtotal: 'Součet',
    rounding: 'Zaokrouhlení',
    total: 'Celkem',
    tendered: 'Přijato hotově',
    change: 'Vráceno',
    settled: 'Uhrazeno',
    remaining: 'Zbývá uhradit',
    watermark: 'TESTOVACÍ DOKLAD',
    page: (page, pages) => `Strana ${String(page)} z ${String(pages)}`,
    fallbackLine: 'Položka',
    creditPayoutLine: 'Výplata kreditu',
    creditTopUpLine: 'Dobití kreditu',
    fee: { cancellation_fee: 'Storno poplatek', no_show_fee: 'Poplatek za nedostavení' },
    tender: {
      cash: 'hotově',
      card_terminal: 'kartou na terminálu',
      gateway: 'online přes Comgate',
      credit: 'kreditem',
      voucher: 'poukazem',
    },
    refundTo: {
      credit: 'na kredit',
      cash: 'hotově',
      card_terminal: 'na kartu přes terminál',
      gateway: 'platební bráně',
    },
    refundReason: {
      closure: 'uzavírka',
      customer_request: 'žádost zákazníka',
      service_problem: 'problém se službou',
      price_change: 'změna ceny',
      recording_error: 'chyba v záznamu',
      other: 'jiný důvod',
      customer_cancelled: 'zrušení zákazníkem',
      payment_too_late: 'platba po vypršení rezervace',
      surplus: 'přeplatek',
      credit_payout: 'výplata kreditu',
    },
  },
  en: {
    title: { receipt: 'Payment receipt', invoice: 'Invoice', credit_note: 'Credit note' },
    seller: 'Seller',
    buyer: 'Buyer',
    details: 'Document',
    companyId: 'Company ID',
    vatId: 'VAT ID',
    notVatPayer: 'Not a VAT payer',
    issued: 'Issued',
    paid: 'Paid',
    place: 'Place',
    reception: 'reception',
    mode: 'Mode',
    testMode: 'test',
    refersTo: 'Refers to',
    returned: 'Refunded',
    reason: 'Reason',
    paymentDate: 'Payment date',
    gatewayAccepted: 'the payment gateway accepted the refund request',
    item: 'Item',
    vat: 'VAT',
    price: 'Price',
    vatRate: 'VAT rate',
    vatBase: 'VAT base',
    vatAmount: 'VAT',
    gross: 'Total',
    subtotal: 'Subtotal',
    rounding: 'Rounding',
    total: 'Total',
    tendered: 'Cash received',
    change: 'Change',
    settled: 'Paid',
    remaining: 'Left to pay',
    watermark: 'TEST DOCUMENT',
    page: (page, pages) => `Page ${String(page)} of ${String(pages)}`,
    fallbackLine: 'Item',
    creditPayoutLine: 'Credit payout',
    creditTopUpLine: 'Credit top-up',
    fee: { cancellation_fee: 'Cancellation fee', no_show_fee: 'No-show fee' },
    tender: {
      cash: 'in cash',
      card_terminal: 'by card terminal',
      gateway: 'online via Comgate',
      credit: 'with credit',
      voucher: 'by voucher',
    },
    refundTo: {
      credit: 'to credit',
      cash: 'in cash',
      card_terminal: 'to the card through the terminal',
      gateway: 'to the payment gateway',
    },
    refundReason: {
      closure: 'closure',
      customer_request: 'customer request',
      service_problem: 'a problem with the service',
      price_change: 'price change',
      recording_error: 'recording error',
      other: 'another reason',
      customer_cancelled: 'cancelled by the customer',
      payment_too_late: 'payment after the booking expired',
      surplus: 'surplus',
      credit_payout: 'credit payout',
    },
  },
}
