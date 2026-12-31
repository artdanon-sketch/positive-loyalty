import { decodeSiteLinkStart, SiteLinkCode } from '@positive/contracts'

import { telegramStartParam } from '../telegram/mini-app'

/**
 * Заявка «подключить карту к заказу на сайте», открытая до входа (31.12.2026). docs/02, раздел 5.6.13.
 *
 * Код приходит тремя путями: страница `/l/<код>` (камера, браузер), `?link=<код>` (программа:
 * `positive-loyalty://open?link=` → MainActivity открывает `/?link=`) и `start_param` `l_<код>` (Telegram).
 * Как приглашение (`pending-invite.ts`), код лежит в localStorage, пока гость входит, и маршрут `/link`
 * берёт его оттуда. Живёт заявка 5 минут — запомненное старше 10 минут не поднимаем.
 */

const STORAGE_KEY = 'positive.guest.site-link'
const TELEGRAM_SEEN_KEY = 'positive.guest.site-link-seen'
const WAY_KEY = 'positive.guest.link-way'
const KEEP_MS = 10 * 60_000

export type LinkWay = 'telegram' | 'app' | 'browser'

export function rememberSiteLink(code: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, at: Date.now() }))
  } catch {
    // Хранилище закрыто (приватный режим) — гость подтвердит, если не уйдёт со страницы.
  }
}

export function readSiteLink(now: number = Date.now()): string | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as {
      code?: unknown
      at?: unknown
    } | null
    if (raw === null || typeof raw.at !== 'number' || now - raw.at > KEEP_MS) return null
    return SiteLinkCode.safeParse(raw.code).success ? (raw.code as string) : null
  } catch {
    return null
  }
}

export function clearSiteLink(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // нечего чистить
  }
}

/** Чем гость открыл карту в прошлый раз на этом телефоне — со второго раза развилки нет. */
export function readLinkWay(): LinkWay | null {
  try {
    const way = window.localStorage.getItem(WAY_KEY)
    return way === 'telegram' || way === 'app' || way === 'browser' ? way : null
  } catch {
    return null
  }
}

export function rememberLinkWay(way: LinkWay | null): void {
  try {
    if (way === null) window.localStorage.removeItem(WAY_KEY)
    else window.localStorage.setItem(WAY_KEY, way)
  } catch {
    // не запомнили — спросим ещё раз
  }
}

/**
 * Код из адреса запуска: `?link=` (программа) — убираем из адреса сразу, как приглашение; `l_<код>` из
 * Telegram принимаем один раз: параметр живёт у Telegram и придёт снова при следующем открытии.
 * true — код найден.
 */
export function captureSiteLink(
  location: Location = window.location,
  history: History = window.history,
): boolean {
  const params = new URLSearchParams(location.search)
  const fromQuery = params.get('link')
  if (fromQuery !== null) {
    params.delete('link')
    const rest = params.toString()
    history.replaceState(
      history.state,
      '',
      `${location.pathname}${rest === '' ? '' : `?${rest}`}${location.hash}`,
    )
    if (!SiteLinkCode.safeParse(fromQuery).success) return false
    rememberSiteLink(fromQuery)
    return true
  }

  const param = telegramStartParam(location)
  const code = decodeSiteLinkStart(param)
  if (param === null || code === null) return false
  try {
    if (window.localStorage.getItem(TELEGRAM_SEEN_KEY) === param) return false
    window.localStorage.setItem(TELEGRAM_SEEN_KEY, param)
  } catch {
    // не запомнили — в худшем случае экран «код больше не работает» при повторном открытии
  }
  rememberSiteLink(code)
  return true
}
