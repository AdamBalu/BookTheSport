import { useTranslation } from 'react-i18next'
import { Chip } from 'react-native-paper'

import { useOutboxStore } from './outbox'

// Pending-sync indicator driven by the outbox size; renders nothing when the outbox is empty.
export const PendingSyncBadge = () => {
  const { t } = useTranslation()
  const size = useOutboxStore((s) => s.size)
  if (size === 0) return null
  return (
    <Chip icon="cloud-upload-outline" testID="offline.pendingSync" accessibilityLiveRegion="polite">
      {t('offline.pending', { count: size })}
    </Chip>
  )
}
