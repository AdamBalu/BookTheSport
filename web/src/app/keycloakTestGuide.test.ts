/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { THEME_RESOURCES } from '../../scripts/keycloak-theme-assets.ts'

const LOGIN = join(THEME_RESOURCES, '..')
const SCRIPT = readFileSync(join(THEME_RESOURCES, 'js', 'test-guide.js'), 'utf8')
const template = () => readFileSync(join(LOGIN, 'template.ftl'), 'utf8')

// bts-test-guide.ftl as Keycloak renders it for one customer and one staff user.
const PANEL = `
  <button id="kc-login">Přihlásit se</button>
  <div class="bts-guide" data-bts-test-guide hidden>
    <button type="button" data-bts-guide-open aria-label="Testovací účty">?</button>
    <dialog aria-label="Testovací účty">
      <button type="button" data-bts-guide-close aria-label="Zavřít">x</button>
      <button type="button" data-bts-copy="test-customer" aria-label="Zkopírovat test-customer"
        data-bts-copied-label="Zkopírováno"><svg><use href="#i-copy"/></svg></button>
      <button type="button" data-bts-copy="KEY234" aria-label="Zkopírovat KEY234"
        data-bts-copied-label="Zkopírováno"><svg><use href="#i-copy"/></svg></button>
      <p><span data-bts-guide-home>Celý návod: tlačítko ? na webu centra</span></p>
    </dialog>
  </div>`

const guide = () => document.querySelector<HTMLElement>('[data-bts-test-guide]')
const element = <T extends Element>(selector: string, type: new () => T): T => {
  const found = document.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`no ${selector}`)
  return found
}
const dialog = () => element('dialog', HTMLDialogElement)
const button = (selector: string) => element(selector, HTMLButtonElement)

// Runs the script as Keycloak loads it (a classic <script> at the end of <body>) on a page served from `hostname`:
// jsdom's own location cannot change host, so the script sees a window whose location says so.
const runOn = (hostname: string) => {
  Object.assign(document, {
    btsHost: new Proxy(window, {
      get: (target, key) => {
        if (key === 'location') return { hostname }
        const value: unknown = Reflect.get(target, key)
        return typeof value === 'function' && key !== 'HTMLElement' ? (value.bind(target) as unknown) : value
      },
    }),
  })
  const script = document.createElement('script')
  script.textContent = `;(function (window) {${SCRIPT}})(document.btsHost)`
  document.body.append(script)
}

const writeText = vi.fn<(value: string) => Promise<void>>()

beforeEach(() => {
  document.body.innerHTML = PANEL
  sessionStorage.clear()
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  // jsdom has no modal dialogs; these follow the platform's open/close and the "close" event.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // jsdom lays nothing out; every control counts as visible.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
})

describe('the dev test-account panel (Keycloak theme)', () => {
  it('renders only inside the btsTestGuide realm-attribute gate, at the end of every page', () => {
    const includes = template().match(/<#include "bts-test-guide\.ftl">/g)
    expect(includes).toHaveLength(1)
    expect(template()).toContain(
      `<#if ((realm.attributes.btsTestGuide)!'') == 'true'><#include "bts-test-guide.ftl"></#if>\n</body>`.replace(
        /\n/g,
        template().includes('\r\n') ? '\r\n' : '\n',
      ),
    )
  })

  it.each(['localhost', 'jih.localhost', '127.0.0.1', 'auth.bookthesport.test'])('shows on the dev host %s', (host) => {
    runOn(host)

    expect(guide()?.hidden).toBe(false)
  })

  it.each(['auth.bookthesport.cz', 'localhost.evil.example', 'test.example.com', 'mytest'])(
    'removes itself on %s',
    (host) => {
      runOn(host)

      expect(guide()).toBeNull()
    },
  )

  it('opens as a modal, keeps Tab inside and gives focus back on close', () => {
    runOn('localhost')
    const launcher = button('[data-bts-guide-open]')
    launcher.focus()

    launcher.click()

    expect(dialog().open).toBe(true)
    const close = button('[data-bts-guide-close]')
    expect(document.activeElement).toBe(close)
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(button('[data-bts-copy="KEY234"]'))
    button('[data-bts-copy="KEY234"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    )
    expect(document.activeElement).toBe(close)

    close.click()

    expect(dialog().open).toBe(false)
    expect(document.activeElement).toBe(launcher)
  })

  it('closes on a click on the backdrop, not inside the panel', () => {
    runOn('localhost')
    button('[data-bts-guide-open]').click()

    button('[data-bts-copy="test-customer"]').click()
    expect(dialog().open).toBe(true)
    dialog().click()

    expect(dialog().open).toBe(false)
  })

  it('copies a value and says so', async () => {
    runOn('localhost')
    const copy = button('[data-bts-copy="test-customer"]')

    copy.click()

    expect(writeText).toHaveBeenCalledWith('test-customer')
    await vi.waitFor(() => {
      expect(copy.getAttribute('aria-label')).toBe('Zkopírováno')
    })
    expect(copy.querySelector('use')?.getAttribute('href')).toBe('#i-check')
  })

  it('links the full guide to the stored centre origin on a dev host, and leaves it text otherwise', () => {
    sessionStorage.setItem('bts-centre-origin', 'http://jih.localhost:4173')
    runOn('localhost')
    expect(document.querySelector('.bts-guide a')?.getAttribute('href')).toBe('http://jih.localhost:4173')

    document.body.innerHTML = PANEL
    sessionStorage.setItem('bts-centre-origin', 'https://evil.example')
    runOn('localhost')
    expect(document.querySelector('.bts-guide a')).toBeNull()
    expect(document.querySelector('[data-bts-guide-home]')?.textContent).toBe('Celý návod: tlačítko ? na webu centra')
  })
})
