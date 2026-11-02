import { jihCentre } from 'src/test/fixtures/centre-context'

import { readCentreContext } from './centreContext'

const setContext = (value: unknown) => {
  Object.assign(window, { __CENTRE_CONTEXT__: value })
}

describe('readCentreContext', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__CENTRE_CONTEXT__')
  })

  it('accepts a context that matches the generated schema', () => {
    setContext(jihCentre)

    expect(readCentreContext()).toEqual({ kind: 'ok', centre: jihCentre })
  })

  it('rejects a context without the racket sport offer', () => {
    const { racketSport: _dropped, ...offers } = jihCentre.offers
    setContext({ ...jihCentre, offers })

    expect(readCentreContext()).toEqual({ kind: 'invalid' })
  })

  it('reads an explicit null as "no centre at this address"', () => {
    setContext(null)

    expect(readCentreContext()).toEqual({ kind: 'notFound' })
  })

  it('rejects a context that does not match the contract', () => {
    setContext({ ...jihCentre, status: 'deleted' })

    expect(readCentreContext()).toEqual({ kind: 'invalid' })
  })

  it('treats a script that never ran as a load failure, not a missing centre', () => {
    expect(readCentreContext()).toEqual({ kind: 'unavailable' })
  })
})
