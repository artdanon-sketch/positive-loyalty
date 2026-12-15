import { decodeTelegramStart, HumanCode } from '@positive/contracts'
import { z } from 'zod'

import { telegramStartParam } from '../telegram/mini-app'

/**
 * Ссылка в заведение, открытая до входа. docs/02, разделы 2.5 и 2.6 · docs/11, У6 и У7.
 *
 * Два вида ссылок:
 * - приглашение друга — `/?venue={заведение}&ref={код}`;
 * - ссылка источника — `/?venue={заведение}&src={код}`: табличка на столе, Instagram.
 *
 * ССЫЛКУ ОТКРЫВАЮТ ДО ВХОДА. Переадресация на экран входа срезает адресную
 * строку, а вход через Telegram и вовсе уводит гостя в другое приложение. Поэтому
 * ссылка читается из адреса при запуске и лежит в localStorage, пока карта
 * не откроется и не примет её (pages/card/components/invite-claim.tsx).
 *
 * Третий вид — та же ссылка внутри Telegram: `t.me/<бот>?startapp=<заведение>_src_<код>`
 * (packages/contracts/src/telegram-start.ts). Мини-приложение открывается по адресу
 * бота, а не по нашему, поэтому заведение приходит не в `venue`, а в `start_param`.
 *
 * ПРИГЛАШЕНИЕ ДРУГА ВАЖНЕЕ ИСТОЧНИКА. Если в ссылке оба кода, берётся приглашение:
 * друг — конкретный человек, которому положены баллы, а табличка — лишь канал.
 *
 * Из адреса параметры убираются сразу: перезагрузка страницы не должна
 * отправлять ссылку второй раз, а скопированная из строки ссылка на карту —
 * тащить за собой чужой код.
 */

const STORAGE_KEY = 'positive.guest.invite'

const remember = (invite: PendingInvite): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(invite))
  } catch {
    // Приватный режим: ссылка не переживёт вход, но и не уронит приложение.
  }
}

const PendingInviteSchema = z
  .object({
    /** Запомненное до появления источников — приглашение друга. */
    kind: z.enum(['referral', 'channel']).default('referral'),
    tenantId: z.uuid(),
    code: HumanCode,
  })
  .strict()

export type PendingInvite = z.infer<typeof PendingInviteSchema>

const TELEGRAM_SEEN_KEY = 'positive.guest.telegram-start'

/**
 * Адрес мини-приложения не очистить: параметр живёт у Telegram, и сохранённая
 * гостем ссылка `t.me/…?startapp=…` принесёт его снова. Принятый параметр
 * помним, чтобы каждое открытие не показывало «вы уже гость».
 */
const captureTelegramStart = (location: Location): void => {
  const param = telegramStartParam(location)
  const start = decodeTelegramStart(param)
  if (param === null || start === null) {
    return
  }

  try {
    if (window.localStorage.getItem(TELEGRAM_SEEN_KEY) === param) {
      return
    }
    window.localStorage.setItem(TELEGRAM_SEEN_KEY, param)
  } catch {
    // Без хранилища — примем ещё раз: сервер ответит «уже гость», вреда нет.
  }

  remember(start)
}

export const captureInvite = (
  location: Location = window.location,
  history: History = window.history,
): void => {
  const params = new URLSearchParams(location.search)

  if (!params.has('venue') && !params.has('ref') && !params.has('src')) {
    captureTelegramStart(location)
    return
  }

  const ref = params.get('ref')
  const invite = PendingInviteSchema.safeParse({
    kind: ref === null ? 'channel' : 'referral',
    tenantId: params.get('venue'),
    code: ref ?? params.get('src'),
  })

  // Битую ссылку не запоминаем: принять её нельзя, а объяснять гостю нечего.
  if (invite.success) {
    remember(invite.data)
  }

  params.delete('venue')
  params.delete('ref')
  params.delete('src')
  const search = params.toString()

  history.replaceState(
    history.state,
    '',
    `${location.pathname}${search === '' ? '' : `?${search}`}${location.hash}`,
  )
}

/**
 * Ссылка заведения или приглашения, прочитанная сканером приложения или вставленная
 * руками: тот же разбор, что у адреса при открытии (`?venue=…&src=…` или `&ref=…`).
 * Запомненное подхватывает карта — ответ «вы вступили» показывает `InviteClaim`.
 * false — это не наша ссылка: сканеру нечего сказать, кроме «не узнали код».
 */
export const rememberInviteLink = (raw: string): boolean => {
  let params: URLSearchParams
  try {
    params = new URL(raw.trim(), window.location.origin).searchParams
  } catch {
    return false
  }

  const ref = params.get('ref')
  const invite = PendingInviteSchema.safeParse({
    kind: ref === null ? 'channel' : 'referral',
    tenantId: params.get('venue'),
    code: ref ?? params.get('src'),
  })

  if (!invite.success) {
    return false
  }
  remember(invite.data)
  return true
}

export const readInvite = (): PendingInvite | null => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) {
      return null
    }

    const parsed = PendingInviteSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export const clearInvite = (): void => {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Нечего стирать — нечего и ронять.
  }
}
