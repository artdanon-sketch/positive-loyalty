import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { useNarrow } from '../../shared/hooks/use-narrow'

/** Закрыть карточку — и забыть, зачем её открывали: форма не должна достаться следующему. */
export const dropGuest = (params: URLSearchParams): void => {
  params.delete('guest')
  params.delete('do')
}

/**
 * Какая карточка открыта — в адресе страницы (`?guest=…`), и как с ней ходят:
 * на компьютере карточка рядом со списком, на телефоне — вместо него, и системная
 * кнопка «назад» возвращает к списку на то же место.
 */
export function useOpenGuest(): {
  readonly params: URLSearchParams
  readonly isNarrow: boolean
  readonly openGuestId: string | null
  /** На экране одна карточка, без списка. */
  readonly showsCardOnly: boolean
  /** Правка адреса без новой записи в истории. */
  readonly updateParams: (change: (next: URLSearchParams) => void) => void
  readonly openCard: (guestId: string) => void
  readonly closeCard: () => void
} {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isNarrow = useNarrow()
  const listScroll = useRef(0)
  const openGuestId = params.get('guest')
  const showsCardOnly = isNarrow && openGuestId !== null

  useLayoutEffect(() => {
    if (isNarrow) {
      window.scrollTo(0, showsCardOnly ? 0 : listScroll.current)
    }
  }, [isNarrow, showsCardOnly])

  const updateParams = (change: (next: URLSearchParams) => void): void => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        change(next)
        return next
      },
      { replace: true },
    )
  }

  const pick = (next: URLSearchParams, guestId: string): void => {
    next.set('guest', guestId)
    // «Сразу подарить» относилось к прежнему гостю.
    next.delete('do')
  }

  const openCard = (guestId: string): void => {
    if (isNarrow) {
      // Новая запись в истории: «назад» на телефоне закрывает карточку, а не раздел.
      listScroll.current = window.scrollY
      const next = new URLSearchParams(params)
      pick(next, guestId)
      setParams(next, { state: { fromList: true } })
      return
    }

    updateParams((next) => {
      pick(next, guestId)
    })
  }

  const closeCard = (): void => {
    if ((location.state as { fromList?: boolean } | null)?.fromList === true) {
      void navigate(-1)
      return
    }

    // Пришли по ссылке прямо в карточку — «назад» увело бы из раздела.
    updateParams(dropGuest)
  }

  return { params, isNarrow, openGuestId, showsCardOnly, updateParams, openCard, closeCard }
}
