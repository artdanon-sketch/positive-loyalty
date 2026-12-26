import { z } from 'zod'

import type { Locale } from '../i18n/dictionaries'

/**
 * Меню заведения внутри приложения: кого показываем во фрейме и чему от него верим.
 * docs/02, раздел 5.6.11.
 *
 * СПИСОК САЙТОВ — ЗДЕСЬ, А НЕ В API. Сайт обязан уметь встроенный вид и разрешить его нашему
 * адресу (`frame-ancestors`), это не настройка заведения. Остальные открываются отдельным
 * окном, как раньше.
 */
const SITES: ReadonlySet<string> = new Set(['https://kefir.asia', 'https://thainuki.asia'])

/** Адрес сайта, который можно показать внутри, или `null`. `www.` сайт сам сводит к голому. */
export function embedOrigin(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url)
    const bare = origin.replace('://www.', '://')
    return SITES.has(bare) && pathname === '/' ? bare : null
  } catch {
    return null
  }
}

/** Адрес сайта с промокодом гостя (`?promo=`): билет из `#` остаётся на месте. */
export function withPromo(url: string, promo: string | undefined): string {
  if (promo === undefined) {
    return url
  }
  const next = new URL(url)
  next.searchParams.set('promo', promo)
  return next.toString()
}

/** Экран с меню заведения. */
export const ORDER_PATH = '/order'

const REFUSED_KEY = 'positive.guest.orderFrameRefused'
/** Сайт отказал (старая версия, выключатель) — час открываем отдельным окном, без второй попытки. */
const REFUSED_MS = 60 * 60_000

export function frameRefused(origin: string, now = Date.now()): boolean {
  try {
    const at = Number(window.localStorage.getItem(`${REFUSED_KEY}.${origin}`))
    return at > 0 && now - at >= 0 && now - at < REFUSED_MS
  } catch {
    return false
  }
}

export function rememberRefusal(origin: string): void {
  try {
    window.localStorage.setItem(`${REFUSED_KEY}.${origin}`, String(Date.now()))
  } catch {
    // Не запомнили — в следующий раз снова покажем кнопку «открыть отдельно».
  }
}

/** Сайт ответил — прошлый отказ был случайным (моргнула связь). */
export function forgetRefusal(origin: string): void {
  try {
    window.localStorage.removeItem(`${REFUSED_KEY}.${origin}`)
  } catch {
    // Хранилища нет — и отказ не записан.
  }
}

/**
 * Имя фрейма — признак встроенного вида для сайта: язык и НАШ адрес, на который сайт отвечает
 * (он сверяет его со своим списком). Имя, а не параметр адреса: переживает перезагрузку сайта
 * и не попадает в его счётчики.
 */
export function frameName(locale: Locale, appOrigin = window.location.origin): string {
  return `positive-loyalty|${locale}|${appOrigin}`
}

const isOutsideUrl = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

const SiteMessage = z.discriminatedUnion('type', [
  /** Встроенный вид включён. `store: false` — хранилище во фрейме закрыто, корзина не выживет. */
  z.object({
    type: z.literal('ready'),
    store: z.boolean(),
    /** Сайт умеет закрывать свои слои по нашей просьбе (v9.632); старый поля не шлёт. */
    back: z.boolean().catch(false),
  }),
  /** Меню нарисовано. */
  z.object({ type: z.literal('shown') }),
  /** Заказ создан или открыт. */
  z.object({ type: z.literal('order'), number: z.number().int().nonnegative() }),
  /** Ссылка наружу: оплата, карта, мессенджер. */
  z.object({
    type: z.literal('open'),
    url: z.string().max(4096).refine(isOutsideUrl),
    kind: z.enum(['pay', 'link']).catch('link'),
  }),
  /** Оплата, открытая отдельным окном, прошла. */
  z.object({ type: z.literal('paid') }),
  z.object({ type: z.literal('close') }),
  /** Ответ на `askSiteBack`: `false` — закрывать было нечего. */
  z.object({ type: z.literal('back'), handled: z.boolean() }),
])
export type SiteMessage = z.infer<typeof SiteMessage>

/** Попросить сайт закрыть верхний слой: блюдо, корзину, меню языка. */
export function askSiteBack(frame: Window, origin: string): void {
  frame.postMessage({ tnApp: 1, type: 'back' }, origin)
}

/** Сообщение сайта — только от его адреса И из нашего фрейма; остальное не читаем. */
export function readSiteMessage(
  event: Pick<MessageEvent, 'data' | 'origin' | 'source'>,
  origin: string,
  frame: Window | null,
): SiteMessage | null {
  if (event.origin !== origin || frame === null || event.source !== frame) {
    return null
  }
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null || !('tnSite' in data) || data.tnSite !== 1) {
    return null
  }
  const parsed = SiteMessage.safeParse(data)
  return parsed.success ? parsed.data : null
}

/** Что показать на экране заказа — в `history.state`: переживает перезагрузку, в адрес не попадает. */
const OrderTarget = z.object({
  url: z.string().refine((url) => embedOrigin(url) !== null),
  name: z.string(),
  venueId: z.string().nullable(),
  orderNumber: z.number().int().nullable(),
  /** Промокод гостя: сайт применит его, когда гость откроет корзину. */
  promo: z.string().optional(),
})
export type OrderTarget = z.infer<typeof OrderTarget>

export function orderTarget(state: unknown): OrderTarget | null {
  const parsed = OrderTarget.safeParse(state)
  return parsed.success ? parsed.data : null
}
