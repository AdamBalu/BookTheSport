import { ToastMessage, ToastSurface } from './ThemedToast.styles'

import type { CustomContentProps, VariantType } from 'notistack'
import type { Ref } from 'react'

const ANNOUNCED_AS: Record<VariantType, 'status' | 'alert'> = {
  default: 'status',
  success: 'status',
  info: 'status',
  error: 'alert',
  warning: 'alert',
}

// notistack's own content announces every variant as an alert; this one follows the drawing and shows the close
// action only on a persistent toast.
export const ThemedToast = ({
  ref,
  id,
  message,
  variant,
  iconVariant,
  hideIconVariant,
  persist,
  action,
  style,
  className,
}: CustomContentProps & { ref?: Ref<HTMLDivElement> }) => {
  const close = typeof action === 'function' ? action(id) : action
  const closable = persist && Boolean(close)
  return (
    <ToastSurface
      ref={ref}
      role={ANNOUNCED_AS[variant]}
      variant={variant}
      closable={closable}
      style={style}
      className={className}
    >
      {!hideIconVariant && iconVariant[variant]}
      <ToastMessage>{message}</ToastMessage>
      {closable && close}
    </ToastSurface>
  )
}
