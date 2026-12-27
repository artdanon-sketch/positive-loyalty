import { getEnv } from '../common/config/env'

import type { TelegramApi } from './telegram-api'
import type { TelegramBotService } from './telegram-bot.service'
import { TelegramInitDataError, verifyTelegramInitData } from './telegram-init-data'
import type { TelegramMiniAppUser } from './telegram-init-data'

/**
 * Два общих бота на время переезда. docs/02, раздел 1.3.4. Владелец 27.12.2026 о новом адресе
 * бота гостей: «Да, меняем».
 *
 * НОВЫЙ — `TELEGRAM_BOT_TOKEN_NEW`, ПРЕЖНИЙ — `TELEGRAM_BOT_TOKEN`. Нет новой переменной —
 * бот один и всё как раньше. Убрали прежнюю — остался один новый.
 *
 * КТО УЖЕ ПЕРЕШЁЛ, МЫ НЕ ХРАНИМ — ЭТО ЗНАЕТ TELEGRAM. Номер человека у всех ботов один, а
 * писать бот может только нажавшему в нём «Начать»; остальным Telegram отвечает «chat not
 * found». Поэтому сначала пишет новый, и ТОЛЬКО при таком ответе — прежний. Своя отметка
 * «перешёл» однажды разошлась бы с правдой, и гость остался бы без сообщений.
 *
 * Обрыв связи — не такой ответ: сообщение могло дойти, и прежний бот прислал бы второе.
 * «Заблокировал» — тоже: гость отказался, обходить отказ через другого бота нельзя.
 */
const NOT_STARTED = /chat not found|can't initiate|PEER_ID_INVALID/i

/** Бот, с которым идёт разговор. */
export interface SharedLine {
  readonly api: TelegramApi
  /** Прежний бот: доживает переезд. */
  readonly former: boolean
}

/** Номер бота — часть ключа до двоеточия. Не секрет, и от перевыпуска ключа не меняется. */
const botId = (token: string): string => token.split(':', 1)[0] ?? ''

/** Ключи: основной бот и прежний. Пусто — такого нет. */
export const sharedTokens = (): { readonly main: string; readonly former: string } => {
  const { telegramBotToken: old, telegramBotTokenNew: fresh } = getEnv()
  if (fresh === '') {
    return { main: old, former: '' }
  }
  return { main: fresh, former: botId(old) === botId(fresh) ? '' : old }
}

export const mainLine = (bot: TelegramBotService): SharedLine => ({ api: bot.api, former: false })

/**
 * Имя бота в базе — рядом с номером сообщения: номера у каждого бота свои, и ответ гостя под
 * сообщением нового бота иначе попал бы под чужое сообщение прежнего. Прежнее имя (`name`)
 * остаётся за прежним ботом: записанное до переезда читается как было.
 */
export const botMark = (name: string, former: boolean): string => {
  const { telegramBotTokenNew: fresh } = getEnv()
  return fresh === '' || former ? name : `${name}:${botId(fresh)}`
}

export interface SharedSent<T> {
  readonly result: T
  readonly former: boolean
}

/**
 * Написать гостю общим ботом. `note` — приписка о переезде: пуста, когда пишет основной.
 * Сообщение уходит один раз: второй бот пробует, только если первому точно отказали.
 */
export const throughShared = async <T>(
  bot: TelegramBotService,
  send: (api: TelegramApi, note: string) => Promise<T>,
): Promise<SharedSent<T>> => {
  try {
    return { result: await send(bot.api, ''), former: false }
  } catch (error) {
    const { former } = bot
    if (!former || !(error instanceof Error && NOT_STARTED.test(error.message))) {
      throw error
    }
    const username = await bot.usernameOrNull()
    const note = username === null ? '' : `\n\nBonusOK → @${username}`
    return { result: await send(former, note), former: true }
  }
}

/**
 * Кто открыл мини-приложение и в каком боте. Подпись считается ключом бота, поэтому карта,
 * открытая по старому QR в прежнем боте, проверяется его ключом.
 */
export const verifySharedInitData = (
  initData: string,
): { readonly user: TelegramMiniAppUser; readonly former: boolean } => {
  const { main, former } = sharedTokens()
  try {
    return { user: verifyTelegramInitData(initData, main), former: false }
  } catch (error) {
    if (former === '' || !(error instanceof TelegramInitDataError)) {
      throw error
    }
    return { user: verifyTelegramInitData(initData, former), former: true }
  }
}
