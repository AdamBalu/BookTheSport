import { FakePayment } from './state'

/**
 * The HTML of the simulator's hosted page: a generic, neutral checkout, never any real gateway's name, logo or colours.
 * It serves the public demo's test payments too, so a big banner says first that no real money moves. Self-contained:
 * inline CSS and SVG, no external asset. Czech only, as the page has no i18n.
 */

const GATEWAY_NAME = 'Testovací platební brána'
/** Obvious test values: the form is a picture of a card form, it posts nothing of them. */
const TEST_CARD = { number: '4111 1111 1111 1111', expiry: '12/34', cvc: '123' }

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`)

const amountOf = (payment: FakePayment) => {
  const value = payment.price / 100
  try {
    return new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: payment.curr }).format(value)
  } catch {
    return `${value.toFixed(2)} ${payment.curr}`
  }
}

/** The shop, as the payer knows it: the host of its return address. */
const merchantOf = (payment: FakePayment) => {
  const url = payment.urlPaid ?? payment.urlCancelled ?? payment.urlPending
  if (url === null) return payment.merchant
  try {
    return new URL(url).hostname
  } catch {
    return payment.merchant
  }
}

const STYLE = `
:root{color-scheme:light dark;--bg:#eef1f5;--surface:#fff;--surface-2:#f6f8fa;--text:#16202c;--muted:#5b6878;
--line:#d9dfe6;--accent:#2f5bd3;--accent-text:#fff;--accent-hover:#244bb5;--banner:#ffd400;--banner-text:#111;
--ok:#16794a;--warn:#a1520b;--shadow:0 1px 2px rgba(16,24,40,.06),0 8px 24px rgba(16,24,40,.08)}
@media (prefers-color-scheme:dark){:root{--bg:#0f141a;--surface:#18202a;--surface-2:#1f2935;--text:#e7ecf2;
--muted:#9aa7b6;--line:#2d3947;--accent:#6c8ff0;--accent-text:#0b1020;--accent-hover:#89a6f5;--ok:#4cc38a;
--warn:#f0a35b;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.35)}}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.banner{background:repeating-linear-gradient(135deg,var(--banner) 0 22px,#ffe866 22px 44px);color:var(--banner-text);
border-bottom:4px solid #111;padding:18px 16px;text-align:center}
.banner strong{display:block;font-size:clamp(18px,4.6vw,28px);line-height:1.2;font-weight:800;letter-spacing:.01em}
.banner span{display:block;margin-top:6px;font-size:14px;font-weight:600}
.wrap{max-width:960px;margin:0 auto;padding:24px 16px 48px}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 20px;font-weight:700;font-size:17px}
.brand svg{flex:none}
.brand small{margin-left:auto;font-weight:600;font-size:12px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:4px 10px;white-space:nowrap}
.grid{display:grid;gap:20px;grid-template-columns:1fr}
@media (min-width:820px){.grid{grid-template-columns:minmax(0,5fr) minmax(0,7fr);align-items:start}}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);padding:24px}
.merchant{margin:0;color:var(--muted);font-size:14px}
.merchant b{color:var(--text);font-weight:600}
.amount{margin:6px 0 18px;font-size:clamp(34px,8vw,44px);line-height:1.1;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:10px 16px;font-size:14px;border-top:1px solid var(--line);padding-top:16px}
dt{color:var(--muted)}
dd{margin:0;text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h2{margin:0 0 14px;font-size:16px}
.methods{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px;padding:0;list-style:none}
.methods li{min-height:44px;display:flex;align-items:center;gap:8px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);font-size:14px;font-weight:600;color:var(--muted)}
.methods li[aria-current]{border:2px solid var(--accent);color:var(--text);background:var(--surface)}
label{display:block;font-size:13px;font-weight:600;color:var(--muted);margin:0 0 6px}
.field{margin:0 0 14px}
.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
input{width:100%;min-height:48px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);color:var(--text);font:inherit;font-variant-numeric:tabular-nums;letter-spacing:.04em}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
.hint{margin:-4px 0 18px;font-size:13px;color:var(--muted)}
form{margin:0}
.pay{width:100%;min-height:52px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-text);font:inherit;font-size:17px;font-weight:700;cursor:pointer;transition:background .15s}
.pay:hover{background:var(--accent-hover)}
.pay:focus-visible,.cancel:focus-visible,.back:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.cancel{display:block;width:100%;min-height:44px;margin-top:8px;border:0;background:none;color:var(--muted);font:inherit;font-size:15px;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.cancel:hover{color:var(--text)}
.foot{margin:20px 0 0;font-size:12px;color:var(--muted);text-align:center}
.result{max-width:520px;margin:0 auto;text-align:center}
.result svg{margin:4px auto 12px;display:block}
.result h1{margin:0 0 8px;font-size:22px}
.result p{margin:0 0 18px;color:var(--muted)}
.back{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:12px;background:var(--accent);color:var(--accent-text);font-weight:700;text-decoration:none}
.ok{color:var(--ok)}.warn{color:var(--warn)}
`

const LOCK = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2.5" fill="currentColor" opacity=".14"/><rect x="4" y="10" width="16" height="11" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="15.5" r="1.6" fill="currentColor"/></svg>`
const CARD_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M2.5 9.5h19" stroke="currentColor" stroke-width="1.6"/></svg>`
const PHONE_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 18.5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`
const DONE_ICON = `<svg class="ok" width="56" height="56" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.6"/><path d="m7.5 12.5 3 3 6-6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const INFO_ICON = `<svg class="warn" width="56" height="56" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.5" r="1.1" fill="currentColor"/></svg>`

/** Every page the simulator serves: the banner, the gateway's name, then the content. */
export const documentOf = (content: string) =>
  `<!doctype html><html lang="cs"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
  `<title>${GATEWAY_NAME}</title><style>${STYLE}</style></head><body>` +
  `<div class="banner" role="alert"><strong>TESTOVACÍ PLATBA — žádné skutečné peníze. ` +
  `Toto je ukázková platební brána BookTheSport.</strong>` +
  `<span lang="en">TEST PAYMENT — no real money. This is BookTheSport's demo payment gateway.</span></div>` +
  `<main class="wrap"><p class="brand">${LOCK}${GATEWAY_NAME}<small>Testovací režim</small></p>${content}</main>` +
  `</body></html>`

export const paymentPage = (payment: FakePayment): string => {
  const amount = escapeHtml(amountOf(payment))
  const summary: [string, string][] = [
    ['Položka', payment.label],
    ['Číslo objednávky', payment.refId],
    ['Plátce', payment.email ?? payment.phone ?? payment.fullName],
    ['ID transakce', payment.transId],
  ]
  const field = (id: string, text: string, value: string, extra = '') =>
    `<div class="field"><label for="${id}">${text}</label>` +
    `<input id="${id}" value="${value}" readonly ${extra}></div>`
  return documentOf(
    `<div class="grid">` +
      `<section class="card" aria-label="Souhrn platby">` +
      `<p class="merchant">Platba pro <b>${escapeHtml(merchantOf(payment))}</b></p>` +
      `<p class="amount">${amount}</p>` +
      `<dl>${summary.map(([term, value]) => `<dt>${term}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>` +
      `</section>` +
      `<section class="card" aria-label="Platba kartou">` +
      `<h2>Způsob platby</h2>` +
      `<ul class="methods"><li aria-current="true">${CARD_ICON}Karta</li><li>${PHONE_ICON}Apple Pay</li>` +
      `<li>${PHONE_ICON}Google Pay</li></ul>` +
      field('card-number', 'Číslo karty', TEST_CARD.number, 'inputmode="numeric" autocomplete="off"') +
      `<div class="row">${field('card-expiry', 'Platnost', TEST_CARD.expiry, 'autocomplete="off"')}` +
      `${field('card-cvc', 'CVC', TEST_CARD.cvc, 'autocomplete="off"')}</div>` +
      `<p class="hint">Testovací údaje jsou vyplněné předem. Nic z nich se nikam neodesílá.</p>` +
      `<form method="post" action="/pay/${payment.transId}/paid"><button class="pay" type="submit">` +
      `Simulovat zaplacení ${amount}</button></form>` +
      `<form method="post" action="/pay/${payment.transId}/cancelled"><button class="cancel" type="submit">` +
      `Zrušit platbu</button></form>` +
      `<p class="foot">Ukázková brána pro předvedení BookTheSport. Platba neproběhne u žádné banky.</p>` +
      `</section></div>`,
  )
}

/** A page with nothing to pay: a finished payment with nowhere to return to, or one the simulator does not know. */
export const resultPage = (title: string, text: string, done: boolean, backUrl: string | null = null): string =>
  documentOf(
    `<section class="card result">${done ? DONE_ICON : INFO_ICON}<h1>${escapeHtml(title)}</h1>` +
      `<p>${escapeHtml(text)}</p>` +
      (backUrl === null || !/^https?:\/\//i.test(backUrl)
        ? ''
        : `<a class="back" href="${escapeHtml(backUrl)}">Zpět do obchodu</a>`) +
      `</section>`,
  )
