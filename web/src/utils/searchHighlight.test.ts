import { searchHighlight } from './searchHighlight'

const hits = (text: string, query: string) =>
  searchHighlight(text, query)
    .filter((segment) => segment.hit)
    .map((segment) => segment.text)

describe('searchHighlight', () => {
  it('ignores case and diacritics both ways', () => {
    expect(hits('Jana Nováková', 'nová')).toEqual(['Nová'])
    expect(hits('Jana Nováková', 'novak')).toEqual(['Novák'])
    expect(hits('Tereza Nováčková', 'NOVA')).toEqual(['Nová'])
  })

  it('keeps the whole text in order', () => {
    expect(searchHighlight('Jana Nováková', 'nová')).toEqual([
      { text: 'Jana ', hit: false },
      { text: 'Nová', hit: true },
      { text: 'ková', hit: false },
    ])
  })

  it('matches a 2-character token only at a word start', () => {
    expect(hits('Jana Nováková', 'ja')).toEqual(['Ja'])
    expect(hits('Jana Nováková', 'an')).toEqual([])
  })

  it('highlights every name token and skips digits and e-mails', () => {
    expect(hits('Jiří Novák', 'jiri novak')).toEqual(['Jiří', 'Novák'])
    expect(hits('Jiří Novák', 'novák 777')).toEqual(['Novák'])
    expect(hits('Jiří Novák', 'jiri@email.cz')).toEqual([])
  })
})
