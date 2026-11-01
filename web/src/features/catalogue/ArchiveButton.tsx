import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { DangerTextButton } from 'src/components/DangerTextButton'

type ArchiveButtonProps = { archived: boolean; pending: boolean; onClick: () => void }

// The edit dialog's footer action (G3, G4): Archivovat in the danger colour, or Obnovit on an archived item.
export const ArchiveButton = ({ archived, pending, onClick }: ArchiveButtonProps) => {
  const { t } = useTranslation()
  const Action = archived ? Button : DangerTextButton
  return (
    <Action variant="text" size="small" loading={pending} onClick={onClick}>
      {t(archived ? 'catalogue.restore' : 'catalogue.archive')}
    </Action>
  )
}
