import { lazy, Suspense } from 'react'

// Dev servers and the owner's preview build (VITE_TEST_GUIDE=true at build time) only; any other build drops the
// import, so neither the guide nor its panel reaches the bundle.
const TestGuide =
  import.meta.env.DEV || import.meta.env.VITE_TEST_GUIDE === 'true'
    ? lazy(async () => ({ default: (await import('src/features/dev-test-guide/TestGuide')).TestGuide }))
    : null

export const TestGuideLauncher = () =>
  TestGuide && (
    <Suspense fallback={null}>
      <TestGuide />
    </Suspense>
  )
