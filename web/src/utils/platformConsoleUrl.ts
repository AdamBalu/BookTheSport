// The console on its own host, with this page's scheme and port: the same web server serves both.
export const platformConsoleUrl = (host: string) => {
  const { protocol, port } = window.location
  return `${protocol}//${host}${port === '' ? '' : `:${port}`}/`
}
