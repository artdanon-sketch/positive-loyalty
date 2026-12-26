import {
  decodeTelegramStart,
  encodeTelegramStart,
  HumanCode,
  PartnerClaimInput,
} from '@positive/contracts'
import { z } from 'zod'

import { insideTelegram, telegramStartParam } from '../telegram/mini-app'
import { openVenueFrom } from '../venue/selected-venue'

import { captureGift } from './pending-gift'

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
 * Четвёртый вид — одноразовое приглашение блогеру `/?venue={заведение}&partner={токен}`
 * (docs/02, раздел 2.15): открыл и вошёл — его участие становится участием партнёра.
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

const PendingInviteSchema = z.union([
  z
    .object({
      /** Запомненное до появления источников — приглашение друга. */
      kind: z.enum(['referral', 'channel']).default('referral'),
      tenantId: z.uuid(),
      code: HumanCode,
    })
    .strict(),
  z
    .object({
      kind: z.literal('partner'),
      tenantId: z.uuid(),
      code: PartnerClaimInput.shape.token,
    })
    .strict(),
])

export type PendingInvite = z.infer<typeof PendingInviteSchema>

/** Ссылка заведения (`src`), друга (`ref`) или блогера (`partner`); null — не наша. */
const inviteFromParams = (params: URLSearchParams): PendingInvite | null => {
  const ref = params.get('ref')
  const partner = params.get('partner')
  const invite = PendingInviteSchema.safeParse(
    partner === null
      ? {
          kind: ref === null ? 'channel' : 'referral',
          tenantId: params.get('venue'),
          code: ref ?? params.get('src'),
        }
      : { kind: 'partner', tenantId: params.get('venue'), code: partner },
  )
  return invite.success ? invite.data : null
}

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

  rememberOnce(param, start)
}

/** Тот же параметр второй раз не принимаем: каждое открытие не должно говорить «вы уже гость». */
const rememberOnce = (param: string, invite: PendingInvite): void => {
  try {
    if (window.localStorage.getItem(TELEGRAM_SEEN_KEY) === param) {
      return
    }
    window.localStorage.setItem(TELEGRAM_SEEN_KEY, param)
  } catch {
    // Без хранилища — примем ещё раз: сервер ответит «уже гость», вреда нет.
  }

  remember(invite)
}

export const captureInvite = (
  location: Location = window.location,
  history: History = window.history,
): void => {
  const params = new URLSearchParams(location.search)

  if (captureGift(params)) {
    params.delete('venue')
    params.delete('gift')
    cleanAddress(params, location, history)
    return
  }

  if (!params.has('venue') && !params.has('ref') && !params.has('src') && !params.has('partner')) {
    captureTelegramStart(location)
    return
  }

  // Битую ссылку не запоминаем: принять её нельзя, а объяснять гостю нечего.
  const invite = inviteFromParams(params)
  if (invite !== null && invite.kind !== 'partner' && insideTelegram()) {
    // Кнопка «Открыть карту» в чате бота (apps/api/.../telegram-welcome.ts) несёт приглашение
    // в адресе и остаётся в чате: каждое нажатие приносило бы его снова.
    rememberOnce(encodeTelegramStart(invite), invite)
  } else if (invite !== null) {
    remember(invite)
  } else if (!params.has('ref') && !params.has('src') && !params.has('partner')) {
    // Одно заведение без кода — кнопка под сообщением о баллах: открыть его карту.
    openVenueFrom(params)
  }

  params.delete('venue')
  params.delete('ref')
  params.delete('src')
  params.delete('partner')
  params.delete('survey')
  cleanAddress(params, location, history)
}

const cleanAddress = (params: URLSearchParams, location: Location, history: History): void => {
  const search = params.toString()

  history.replaceState(
    history.state,
    '',
    `${location.pathname}${search === '' ? '' : `?${search}`}${location.hash}`,
  )
}

/**
 * Ссылка заведения или приглашения, прочитанная сканером приложения или вставленная
 * руками: тот же разбор, что у адреса при открытии (`?venue=…&src=…` или `&ref=…`),
 * и ссылка той же таблички для Telegram.
 * null — это не наша ссылка. Запомнить — `rememberInvite`; карта подхватит его сама
 * и скажет «вы вступили» (`InviteClaim`).
 */
export const inviteFromLink = (raw: string): PendingInvite | null => {
  try {
    const { searchParams } = new URL(raw.trim(), window.location.origin)

    // На табличке может быть и вторая ссылка — `t.me/<бот>?startapp=…`, а у QR друга с 23.12 —
    // ссылка в чат бота `t.me/<бот>?start=…` с тем же параметром.
    return (
      inviteFromParams(searchParams) ??
      decodeTelegramStart(searchParams.get('startapp')) ??
      decodeTelegramStart(searchParams.get('start'))
    )
  } catch {
    return null
  }
}

export const rememberInvite = remember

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
