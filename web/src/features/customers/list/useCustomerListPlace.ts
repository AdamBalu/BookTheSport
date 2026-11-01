import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { isSearchable, searchQueryOf } from 'src/components/customer-search/useCustomerSearch'

const LIST_DEBOUNCE_MS = 250
const PAGE_PARAM = 'page'
const GROUP_PARAM = 'group'
const PAGE_PATTERN = /^[1-9]\d{0,5}$/u
const GROUP_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu

type Place = { pageNumber: number; groupId: string | null; held: string }

// The search text stays in the history entry's state, never the URL (customers design §11, XC-16): Back and a reload
// return it, a shared link does not carry it.
const carriedQuery = (state: unknown) =>
  typeof state === 'object' && state !== null && 'query' in state && typeof state.query === 'string' ? state.query : ''

const effectiveQuery = (text: string) => {
  const query = searchQueryOf(text)
  return isSearchable(query) ? query : undefined
}

const targetOf = (pathname: string, search: string, { pageNumber, groupId, held }: Place) => {
  const params = new URLSearchParams(search)
  if (groupId === null) params.delete(GROUP_PARAM)
  else params.set(GROUP_PARAM, groupId)
  if (pageNumber === 0) params.delete(PAGE_PARAM)
  else params.set(PAGE_PARAM, String(pageNumber + 1))
  return {
    to: { pathname, search: params.toString() },
    state: held === '' ? null : { query: held },
  }
}

// The list's place: the page and the group in the URL (the page is 1-based there), the settled search in the history
// entry. The history entry alone decides what is fetched, so Back changes the page and the search together; the typed
// text is a draft that writes through once it settles, and follows an entry someone else navigated to.
export const useCustomerListPlace = () => {
  const location = useLocation()
  const { pathname, search, key } = location
  const navigate = useNavigate()
  const params = new URLSearchParams(search)
  const rawPage = params.get(PAGE_PARAM) ?? ''
  const rawGroup = params.get(GROUP_PARAM) ?? ''
  const pageNumber = PAGE_PATTERN.test(rawPage) ? Number(rawPage) - 1 : 0
  const groupId = GROUP_PATTERN.test(rawGroup) ? rawGroup : null
  const held = carriedQuery(location.state)

  const [text, setText] = useState(held)
  const settled = useDebouncedValue(searchQueryOf(text), LIST_DEBOUNCE_MS)
  const [seenKey, setSeenKey] = useState(key)
  if (seenKey !== key) {
    setSeenKey(key)
    if (held !== settled) setText(held)
  }

  const settling = settled !== searchQueryOf(text)
  useEffect(() => {
    if (settling || settled === held) return
    const sameList = effectiveQuery(settled) === effectiveQuery(held)
    const place = { pageNumber: sameList ? pageNumber : 0, groupId, held: settled }
    const { to, state: next } = targetOf(pathname, search, place)
    void navigate(to, { replace: true, state: next })
  }, [settling, settled, held, pageNumber, groupId, pathname, search, navigate])

  const place = { pageNumber, groupId, held }
  return {
    text,
    setText,
    pageNumber,
    groupId,
    query: effectiveQuery(held),
    goToPage: (next: number) => {
      const { to, state: nextState } = targetOf(pathname, search, { ...place, pageNumber: next })
      void navigate(to, { state: nextState })
    },
    setGroup: (next: string | null) => {
      const { to, state: nextState } = targetOf(pathname, search, { ...place, pageNumber: 0, groupId: next })
      void navigate(to, { state: nextState })
    },
    targetForPage: (next: number) => targetOf(pathname, search, { ...place, pageNumber: next }),
  }
}
