import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../common/config/env'

import { botMark, sharedTokens, throughShared } from './shared-bots'
import { TelegramError } from './telegram-api'
import type { TelegramApi } from './telegram-api'
import type { TelegramBotService } from './telegram-bot.service'
import { TelegramBotService as Bots } from './telegram-bot.service'
import { movedMessage, movedUrl } from './telegram-moved'
import { describeBot } from './telegram-profile'

const OLD = `1000000001:${'s'.repeat(35)}`
const NEW = `2000000002:${'n'.repeat(35)}`

const env = (old: string | undefined, fresh: string | undefined): void => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', old)
  vi.stubEnv('TELEGRAM_BOT_TOKEN_NEW', fresh)
  resetEnvCache()
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  resetEnvCache()
})

describe('Какой бот основной', () => {
  it('БЕЗ НОВОЙ ПЕРЕМЕННОЙ ВСЁ КАК СЕЙЧАС: ОДИН БОТ, ПРЕЖНИЕ МЕТКИ В БАЗЕ', () => {
    // Переменной нет, или её очистили при откате.
    env(OLD, undefined)
    expect(sharedTokens()).toEqual({ main: OLD, former: '' })
    env(OLD, '')
    expect(sharedTokens()).toEqual({ main: OLD, former: '' })
    expect(new Bots().former).toBeNull()
    expect(botMark('SHARED', false)).toBe('SHARED')
  })

  it('новый задан — он основной, а метки прежнего остаются за прежним', () => {
    env(OLD, NEW)
    expect(sharedTokens()).toEqual({ main: NEW, former: OLD })
    expect(botMark('SHARED', false)).toBe('SHARED:2000000002')
    expect(botMark('SHARED', true)).toBe('SHARED')
  })

  it('прежнего выключили — остался новый; один и тот же бот дважды — не переезд', () => {
    // Скопировали с пробелом — тоже годится.
    env(undefined, ` ${NEW}\n`)
    expect(sharedTokens()).toEqual({ main: NEW, former: '' })
    // Прежнюю переменную очистили, а не удалили — сервер всё равно запускается.
    env('', NEW)
    expect(sharedTokens()).toEqual({ main: NEW, former: '' })
    env(`2000000002:${'z'.repeat(35)}`, NEW)
    expect(sharedTokens()).toEqual({ main: NEW, former: '' })
  })
})

describe('Одно сообщение — один бот', () => {
  const main = {} as TelegramApi
  const former = {} as TelegramApi
  const bot = {
    api: main,
    former,
    usernameOrNull: () => Promise.resolve('new_bot'),
  } as unknown as TelegramBotService
  const send = vi.fn<(api: TelegramApi, note: string) => Promise<number>>()

  beforeEach(() => {
    send.mockReset()
  })
  const refusal = (reason: string) => new TelegramError('sendMessage', reason)

  it.each([
    'Bad Request: chat not found',
    "Forbidden: bot can't initiate conversation with a user",
  ])('%s — пишет прежний и называет нового', async (reason) => {
    send.mockRejectedValueOnce(refusal(reason)).mockResolvedValueOnce(7)
    expect(await throughShared(bot, send)).toEqual({ result: 7, former: true })
    expect(send.mock.calls).toEqual([
      [main, ''],
      [former, '\n\nBonusOK → @new_bot'],
    ])
  })

  it.each([
    'сеть недоступна или ответ не дождались',
    'Forbidden: bot was blocked by the user',
    'Too Many Requests: retry after 5',
  ])('%s — второй бот НЕ пишет: было бы два сообщения или обход отказа', async (reason) => {
    send.mockRejectedValue(refusal(reason))
    await expect(throughShared(bot, send)).rejects.toThrow(reason)
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('Кого знает бот', () => {
  it('НЕ БЫЛ В НОВОМ — СПРАШИВАЕМ ПРЕЖНЕГО: ГОСТЬ ДЛЯ ПРОМОКОДА НЕ ПРОПАДАЕТ', async () => {
    env(OLD, NEW)
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        Response.json(
          url.includes(NEW)
            ? { ok: false, description: 'Bad Request: chat not found' }
            : { ok: true, result: { id: 42, type: 'private', username: 'ira' } },
        ),
      ),
    )
    expect(await new Bots().person('42')).toEqual({ username: 'ira', displayName: null })
  })
})

describe('Слова прежнего бота', () => {
  it('ru, en, th; чужой хвост в ссылку не подставляется', () => {
    expect(movedMessage('new_bot', 'ru').text).toContain('переехал')
    expect(movedMessage('new_bot', 'th').text).toContain('ย้าย')
    expect(movedMessage('new_bot', 'zh').text).toContain('moved')
    expect(movedUrl('new_bot', 'a&b=c')).toBe('https://t.me/new_bot')
  })
})

describe('Описание нового бота', () => {
  it('УКЛАДЫВАЕТСЯ В ПРЕДЕЛЫ TELEGRAM И ВТОРОЙ РАЗ НЕ ПИШЕТСЯ', async () => {
    const long = new Map<string, string>()
    const short = new Map<string, string>()
    const api = {
      getDescription: (l: string) => Promise.resolve(long.get(l) ?? ''),
      getShortDescription: (l: string) => Promise.resolve(short.get(l) ?? ''),
      setDescription: vi.fn((l: string, text: string) => Promise.resolve(void long.set(l, text))),
      setShortDescription: vi.fn((l: string, text: string) =>
        Promise.resolve(void short.set(l, text)),
      ),
    }
    await describeBot(api as unknown as TelegramApi)
    await describeBot(api as unknown as TelegramApi)

    expect([...long.keys()]).toEqual(['ru', 'en', 'th'])
    expect(Math.max(...[...long.values()].map((text) => text.length))).toBeLessThanOrEqual(512)
    expect(Math.max(...[...short.values()].map((text) => text.length))).toBeLessThanOrEqual(120)
    expect(api.setDescription).toHaveBeenCalledTimes(3)
    expect(api.setShortDescription).toHaveBeenCalledTimes(3)
  })
})
