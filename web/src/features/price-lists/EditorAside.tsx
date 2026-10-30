import { SectionColumn } from 'src/components/SectionColumn'

import { ListLockNote } from './ListLockNote'
import { PreviewCard } from './PreviewCard'
import { PriceListNotes } from './PriceListNotes'

import type { ListLock } from './priceLists.format'
import type { ComponentProps } from 'react'

type PreviewProps = ComponentProps<typeof PreviewCard>

type EditorAsideProps = {
  lock: ListLock | null
  onOpen: (listId: string) => void
  preview: Omit<PreviewProps, 'basis'>
  basis: PreviewProps['basis']
}

// The editor's right column: the preview and the two notes, or, on a list that cannot be edited, why (G6 archived).
export const EditorAside = ({ lock, onOpen, preview, basis }: EditorAsideProps) => (
  <SectionColumn>
    {lock ? (
      <ListLockNote lock={lock} onOpen={onOpen} />
    ) : (
      <>
        <PreviewCard {...preview} basis={basis} />
        <PriceListNotes />
      </>
    )}
  </SectionColumn>
)
