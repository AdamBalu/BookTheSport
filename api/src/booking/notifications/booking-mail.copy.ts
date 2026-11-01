import { Language } from '../../../generated/prisma'

type WatchPart = 'all_day' | 'afternoon' | 'evening'

interface KindCopy {
  /** `what`: "Squash, čt 12. 11. 2026, 18:00", or without the activity when an order has several courts. */
  subject: (what: string) => string
  heading: string
}

interface BookingMailCopy {
  greeting: string
  myBookings: string
  book: string
  code: string
  /** The QR's `alt`, for a mail client that blocks images. */
  codeAlt: string
  confirmed: KindCopy & { price: (total: string) => string; paid: string }
  reminder: KindCopy & { caption: string }
  cancelled: KindCopy & {
    fee: (fee: string) => string
    refundToCredit: (amount: string, centre: string) => string
    refundToOriginal: (amount: string) => string
    refundToVoucher: (amount: string) => string
    bookAgain: string
  }
  /** The uses as they went (passes design §13.3); the mails say what has happened, the previews what will. */
  passUses: { returned: (uses: number) => string; kept: (uses: number) => string }
  moved: KindCopy & { now: string; was: string; newPrice: (total: string) => string; codeStays: string }
  expired: KindCopy & { body: string }
  closure: KindCopy & { body: string; reception: (contact: string) => string }
  watch: KindCopy & { part: Record<WatchPart, string>; body: string }
}

/** Design §2.7, binding; frames G-N3–G-N5. Gender-neutral, no names, no promise the system does not keep. */
export const BOOKING_MAIL_COPY: Readonly<Record<Language, BookingMailCopy>> = {
  cs: {
    greeting: 'Dobrý den,',
    myBookings: 'Moje rezervace',
    book: 'Rezervovat',
    code: 'Kód rezervace',
    codeAlt: 'QR kód rezervace',
    confirmed: {
      subject: (what) => `Rezervace potvrzena: ${what}`,
      heading: 'Rezervace je potvrzená',
      price: (total) => `Cena ${total} · zaplatíte na recepci`,
      paid: 'Zaplaceno',
    },
    reminder: {
      subject: (what) => `Připomínka: ${what}`,
      heading: 'Připomínáme vaši rezervaci',
      caption: 'Připomínky můžete vypnout v profilu.',
    },
    cancelled: {
      subject: (what) => `Rezervace zrušena: ${what}`,
      heading: 'Rezervace je zrušená',
      fee: (fee) => `Storno poplatek: ${fee}`,
      refundToCredit: (amount, centre) => `Vrácení ${amount}: na váš kredit u ${centre}`,
      refundToOriginal: (amount) => `Vrácení ${amount}: původním způsobem platby`,
      refundToVoucher: (amount) => `Vrácení ${amount}: na poukaz`,
      bookAgain: 'Rezervovat znovu',
    },
    passUses: {
      returned: (uses) => `Vstupy z permanentky (${String(uses)}) jsme vrátili.`,
      kept: (uses) => `Vstupy z permanentky (${String(uses)}) se nevrací.`,
    },
    moved: {
      subject: (what) => `Rezervace přesunuta: ${what}`,
      heading: 'Rezervace je přesunutá',
      now: 'Nově',
      was: 'Původně',
      newPrice: (total) => `Nová cena: ${total}`,
      codeStays: 'Kód zůstává stejný.',
    },
    expired: {
      subject: (what) => `Rezervace vypršela: ${what}`,
      heading: 'Rezervace vypršela',
      body: 'Rezervaci se nepodařilo včas dokončit, proto jsme čas uvolnili. Pokud je stále volný, můžete ho rezervovat znovu.',
    },
    closure: {
      subject: (what) => `Kurt bude zavřený: ${what}`,
      heading: 'Kurt bude v čase vaší rezervace zavřený',
      body: 'Rezervace zůstává platná. Recepce ji přesune, nebo zruší bez poplatku.',
      reception: (contact) => `Recepce: ${contact}`,
    },
    watch: {
      subject: (what) => `Uvolnil se čas: ${what}`,
      heading: 'V hlídaném čase se něco uvolnilo',
      part: { all_day: '', afternoon: ' odpoledne', evening: ' večer' },
      body: 'Termín tím nedržíme: kdo dřív rezervuje, ten hraje.',
    },
  },
  en: {
    greeting: 'Hello,',
    myBookings: 'My bookings',
    book: 'Book',
    code: 'Booking code',
    codeAlt: 'Booking QR code',
    confirmed: {
      subject: (what) => `Booking confirmed: ${what}`,
      heading: 'Your booking is confirmed',
      price: (total) => `Price ${total} · pay at reception`,
      paid: 'Paid',
    },
    reminder: {
      subject: (what) => `Reminder: ${what}`,
      heading: 'A reminder of your booking',
      caption: 'You can turn reminders off in your profile.',
    },
    cancelled: {
      subject: (what) => `Booking cancelled: ${what}`,
      heading: 'Your booking is cancelled',
      fee: (fee) => `Cancellation fee: ${fee}`,
      refundToCredit: (amount, centre) => `Refund of ${amount}: to your credit at ${centre}`,
      refundToOriginal: (amount) => `Refund of ${amount}: by the original payment method`,
      refundToVoucher: (amount) => `Refund of ${amount}: to the voucher`,
      bookAgain: 'Book again',
    },
    passUses: {
      returned: (uses) => `The uses from your pass (${String(uses)}) have been returned.`,
      kept: (uses) => `The uses from your pass (${String(uses)}) are not returned.`,
    },
    moved: {
      subject: (what) => `Booking moved: ${what}`,
      heading: 'Your booking has moved',
      now: 'Now',
      was: 'Was',
      newPrice: (total) => `New price: ${total}`,
      codeStays: 'The code stays the same.',
    },
    expired: {
      subject: (what) => `Booking expired: ${what}`,
      heading: 'Your booking expired',
      body: "The booking wasn't completed in time, so the time was released. If it's still free, you can book it again.",
    },
    closure: {
      subject: (what) => `Court closed: ${what}`,
      heading: 'The court will be closed during your booking',
      body: 'Your booking stays valid. Reception will move it, or cancel it free of charge.',
      reception: (contact) => `Reception: ${contact}`,
    },
    watch: {
      subject: (what) => `A time opened up: ${what}`,
      heading: 'A time opened up while you were watching',
      part: { all_day: '', afternoon: ' in the afternoon', evening: ' in the evening' },
      body: 'Watching does not hold a time: whoever books first plays.',
    },
  },
}
