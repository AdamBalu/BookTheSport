// jsdom's File cannot cross MSW's fetch interceptor inside a jsdom FormData ("reading '_buffer'"), so upload
// tests swap FormData for a recorder: the request still goes through axios and MSW, the parts are asserted here.
export const recordFormData = () => {
  const parts: [string, unknown][] = []
  vi.stubGlobal(
    'FormData',
    class {
      append(name: string, value: unknown) {
        parts.push([name, value])
      }
    },
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  return parts
}
