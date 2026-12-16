import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useGoBack } from '../navigation/go-back'

/** Открыт ли лист с этим именем, как открыть и закрыть; `trigger` — кнопке, которая открывает. */
export function useSheet(name: string): {
  readonly open: boolean
  readonly show: () => void
  readonly close: () => void
  readonly trigger: RefObject<HTMLButtonElement>
} {
  const location = useLocation()
  const navigate = useNavigate()
  const open = (location.state as { sheet?: unknown } | null)?.sheet === name
  const trigger = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(open)
  // Стабильная ссылка: опрос кошелька перерисовывает страницу, и новая функция
  // заново ставила бы фокус на «Готово» посреди чтения кода.
  const close = useGoBack()

  // Фокус — на кнопку, когда лист закрылся любым путём, включая системное «назад».
  useEffect(() => {
    if (wasOpen.current && !open) {
      trigger.current?.focus()
    }
    wasOpen.current = open
  }, [open])

  return {
    open,
    show: () => {
      void navigate('.', { state: { sheet: name } })
    },
    close,
    trigger,
  }
}
