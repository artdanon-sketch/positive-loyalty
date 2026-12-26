import { z } from 'zod'

import { rememberLinkedSurvey } from '../survey/linked-survey'

/** Какое заведение открыто на карте. Переживает перезагрузку. */
const VENUE_STORAGE_KEY = 'positive.guest.venue'
const VENUE_CHANGED = 'positive:venue'

export const readSelectedVenue = (): string | null => {
  try {
    return window.localStorage.getItem(VENUE_STORAGE_KEY)
  } catch {
    return null
  }
}

/** Запомнить выбор — карта откроется на нём, даже если выбран он на другом экране. */
export const rememberSelectedVenue = (tenantId: string): void => {
  try {
    window.localStorage.setItem(VENUE_STORAGE_KEY, tenantId)
  } catch {
    // Не запомнили — откроется первое заведение, как раньше.
  }
}

/** «Выйти»: следующий гость на этом телефоне не должен открыть карту на чужом выборе. */
export const forgetSelectedVenue = (): void => {
  try {
    window.localStorage.removeItem(VENUE_STORAGE_KEY)
  } catch {
    // Нечего забывать.
  }
}

/**
 * Кнопка под сообщением о баллах: `/?venue={заведение}` — открыть карту этого заведения.
 * Не наш адрес — ничего не делает. Уже открытую карту переключает событие.
 */
export const openVenueFrom = (params: URLSearchParams): void => {
  const venue = z.uuid().safeParse(params.get('venue'))
  if (venue.success) {
    rememberSelectedVenue(venue.data)
    window.dispatchEvent(new CustomEvent(VENUE_CHANGED, { detail: venue.data }))
    rememberLinkedSurvey(params)
  }
}

export const onVenueOpened = (listener: (tenantId: string) => void): (() => void) => {
  const handle = (event: Event): void => {
    if (event instanceof CustomEvent && typeof event.detail === 'string') {
      listener(event.detail)
    }
  }
  window.addEventListener(VENUE_CHANGED, handle)
  return () => {
    window.removeEventListener(VENUE_CHANGED, handle)
  }
}
