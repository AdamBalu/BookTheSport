import { createContext, use } from 'react'

// True under a shell's main region: a page-level state fills the space below its bars instead of the whole viewport.
export const InShellContext = createContext(false)

export const useInShell = () => use(InShellContext)
