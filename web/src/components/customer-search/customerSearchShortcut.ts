export const CUSTOMER_SEARCH_ATTRIBUTE = 'data-customer-search'

const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

// "/" from any staff screen, except while typing: focuses the mounted search field, else reports there is none.
export const focusCustomerSearch = (event: KeyboardEvent) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return 'ignored'
  if (event.target instanceof Element && event.target.closest(TYPING)) return 'ignored'
  event.preventDefault()
  const field = document.querySelector<HTMLInputElement>(`[${CUSTOMER_SEARCH_ATTRIBUTE}]`)
  if (!field) return 'missing'
  field.focus()
  return 'focused'
}
