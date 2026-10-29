import { jihLook } from 'src/test/mocks/site.mock'

import { currentLogoId } from './look.format'

describe('currentLogoId', () => {
  it("is the logo's Document id the api sends", () => {
    expect(currentLogoId(jihLook)).toBe('d0c00000-0000-4000-8000-000000000001')
  })

  it('is null without a logo', () => {
    expect(currentLogoId({ ...jihLook, logo: null, logoDocumentId: null })).toBeNull()
  })

  it('is unknown when a logo comes without its id, so publishing fails closed', () => {
    expect(currentLogoId({ ...jihLook, logoDocumentId: null })).toBeUndefined()
  })
})
