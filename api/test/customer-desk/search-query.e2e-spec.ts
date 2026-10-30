import { parseSearchQuery } from '../../src/customer-desk/search/search-query'

const terms = (overrides: object) => ({
  kind: 'terms',
  names: [],
  prefixes: [],
  digits: [],
  phoneText: null,
  emailText: null,
  ...overrides,
})

/** CUS-1 (customers design §2.2): the pure classifier of the search box, no app needed (a probe). */
describe('parseSearchQuery', () => {
  it('refuses fewer than 2 or more than 100 characters after trimming, and more than 4 words', () => {
    expect(parseSearchQuery(' a ')).toEqual({ kind: 'invalid' })
    expect(parseSearchQuery('x'.repeat(101))).toEqual({ kind: 'invalid' })
    expect(parseSearchQuery('jana marie eva nová kos')).toEqual({ kind: 'invalid' })
    expect(parseSearchQuery(`  ${'x'.repeat(100)}  `)).toEqual(
      terms({ names: ['x'.repeat(100)], numbers: ['x'.repeat(100)] }),
    )
  })

  it('collapses whitespace and sorts name tokens by length: 3+ anywhere, 2 a name start, 1 dropped', () => {
    expect(parseSearchQuery('  Jana \t  Nováková  ')).toEqual(
      terms({ names: ['Jana', 'Nováková'], numbers: ['Jana Nováková'] }),
    )
    expect(parseSearchQuery('no j ja')).toEqual(terms({ prefixes: ['no', 'ja'], numbers: ['no j ja'] }))
    expect(parseSearchQuery('a b')).toEqual({ kind: 'empty' })
    expect(parseSearchQuery('12')).toEqual({ kind: 'empty' })
  })

  it('reads digit tokens as phone fragments, the whole digit query as a phone and as a customer number', () => {
    expect(parseSearchQuery('+420 777 123 456')).toEqual(
      terms({
        digits: ['420', '777', '123', '456'],
        phoneText: '+420 777 123 456',
        numbers: ['+420 777 123 456', '420777123456'],
      }),
    )
    expect(parseSearchQuery('007123')).toEqual(
      terms({ digits: ['007123'], phoneText: '007123', numbers: ['007123', '7123'] }),
    )
    expect(parseSearchQuery('(777) 12')).toEqual(
      terms({ digits: ['777'], phoneText: '(777) 12', numbers: ['(777) 12', '77712'] }),
    )
  })

  it('combines classes: a name and a phone fragment, an e-mail token, an imported number', () => {
    expect(parseSearchQuery('novák 777')).toEqual(terms({ names: ['novák'], digits: ['777'], numbers: ['novák 777'] }))
    expect(parseSearchQuery('Jana.N@Example.com')).toEqual(
      terms({ emailText: 'Jana.N@Example.com', numbers: ['Jana.N@Example.com'] }),
    )
    expect(parseSearchQuery('A-1234')).toEqual(terms({ names: ['A-1234'], numbers: ['A-1234'] }))
  })

  it('reads a 43-character base64url token as a booking QR code and nothing else', () => {
    const token = 'Ab_-0123456789abcdefghijklmnopqrstuvwxyzABC'
    expect(parseSearchQuery(` ${token} `)).toEqual({ kind: 'qr', token })
    expect(parseSearchQuery(`${token}D`)).toEqual(terms({ names: [`${token}D`], numbers: [`${token}D`] }))
  })

  it('passes LIKE wildcards through as typed: the function folds, then escapes them', () => {
    expect(parseSearchQuery('50%_\\x')).toEqual(terms({ names: ['50%_\\x'], numbers: ['50%_\\x'] }))
  })
})
