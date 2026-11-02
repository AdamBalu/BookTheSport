export const noForward = (...names: string[]) => ({
  shouldForwardProp: (prop: PropertyKey) => !names.includes(String(prop)),
})
