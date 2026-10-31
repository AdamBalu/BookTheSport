// A whole-page navigation away from the app (the gateway's hosted page): the one place that calls it, so a test can
// stand in for the browser, which jsdom's location does not allow.
export const leavePage = (url: string) => {
  window.location.assign(url)
}
