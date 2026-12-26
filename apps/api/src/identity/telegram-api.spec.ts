import { afterEach, describe, expect, it, vi } from 'vitest'

import { parseLoginApproval, parseStart, senderOf, TelegramApi } from './telegram-api'
import type { TelegramUpdate } from './telegram-api'

/**
 * Разбор сообщений бота. Всё, что приходит от Telegram, — чужой ввод
 * (docs/05, API10: вебхук проверяется как пользовательский ввод, а не как
 * доверенный источник). Поэтому проверяем в первую очередь то, что НЕ должно
 * приниматься за команду входа.
 */

const update = (message: Record<string, unknown> | undefined): TelegramUpdate =>
  ({ update_id: 42, ...(message === undefined ? {} : { message }) }) as TelegramUpdate

const person = {
  id: 778899,
  is_bot: false,
  first_name: 'Анна',
  last_name: 'К',
  language_code: 'ru',
}

const privateChat = { id: 778899, type: 'private' }

describe('parseStart', () => {
  it('разбирает «Запустить» с кодом из ссылки', () => {
    const result = parseStart(
      update({ from: person, chat: privateChat, text: '/start AbC-123_xyz' }),
    )

    expect(result).toEqual({
      updateId: 42,
      userId: '778899',
      chatId: '778899',
      displayName: 'Анна К',
      locale: 'ru',
      payload: 'AbC-123_xyz',
    })
  })

  it('принимает «Запустить» без кода — гость открыл бота сам', () => {
    expect(parseStart(update({ from: person, chat: privateChat, text: '/start' }))?.payload).toBe(
      null,
    )
  })

  it('принимает форму с именем бота', () => {
    const result = parseStart(
      update({ from: person, chat: privateChat, text: '/start@positive_bot код' }),
    )

    expect(result?.payload).toBe('код')
  })

  it('не принимает обычный текст за команду', () => {
    expect(parseStart(update({ from: person, chat: privateChat, text: 'привет' }))).toBe(null)
  })

  it('не принимает команду, к которой дописали лишнее', () => {
    // «/startle» — не «/start». Без границы слова сюда прошла бы любая
    // команда, начинающаяся с этих букв.
    expect(parseStart(update({ from: person, chat: privateChat, text: '/startle код' }))).toBe(null)
  })

  it('не принимает команду с двумя словами после неё', () => {
    // Код в ссылке — одно слово. Два означают, что это не наша ссылка.
    expect(parseStart(update({ from: person, chat: privateChat, text: '/start код ещё' }))).toBe(
      null,
    )
  })

  it('игнорирует групповые чаты', () => {
    // Иначе кто угодно добавляет бота в группу, пишет туда чужой код
    // из ссылки — и подтверждает вход вместо владельца ссылки.
    const result = parseStart(
      update({ from: person, chat: { id: -100, type: 'supergroup' }, text: '/start код' }),
    )

    expect(result).toBe(null)
  })

  it('игнорирует сообщения от других ботов', () => {
    const bot = { ...person, is_bot: true }
    expect(parseStart(update({ from: bot, chat: privateChat, text: '/start код' }))).toBe(null)
  })

  it('игнорирует обновления без сообщения', () => {
    expect(parseStart(update(undefined))).toBe(null)
  })

  it('игнорирует сообщение без отправителя', () => {
    expect(parseStart(update({ chat: privateChat, text: '/start код' }))).toBe(null)
  })

  it('приводит язык к четырём языкам продукта', () => {
    const withLang = (code: string | undefined): string | undefined =>
      parseStart(
        update({
          from: { ...person, ...(code === undefined ? {} : { language_code: code }) },
          chat: privateChat,
          text: '/start код',
        }),
      )?.locale

    expect(withLang('en')).toBe('en')
    expect(withLang('th')).toBe('th')
    // Китайский приходит с областью — берём язык, а не весь код.
    expect(withLang('zh-hans')).toBe('zh')
    // Незнакомый язык не выдумываем: русский лучше пустых строк перевода.
    expect(withLang('de')).toBe('ru')
    expect(withLang(undefined)).toBe('ru')
  })

  it('обходится без имени, если профиль пуст', () => {
    const nameless = { id: 1, is_bot: false }
    expect(
      parseStart(update({ from: nameless, chat: { id: 1, type: 'private' }, text: '/start код' }))
        ?.displayName,
    ).toBe(null)
  })
})

describe('parseLoginApproval', () => {
  const press = (query: Record<string, unknown>): TelegramUpdate =>
    ({ update_id: 43, callback_query: query }) as TelegramUpdate

  const base = {
    id: 'cb-1',
    from: person,
    data: 'login:AbC_12-xyz',
    message: { message_id: 7, chat: privateChat },
  }

  it('разбирает нажатие «Это я, войти»', () => {
    expect(parseLoginApproval(press(base))).toEqual({
      updateId: 43,
      callbackId: 'cb-1',
      userId: '778899',
      chatId: '778899',
      messageId: 7,
      nonce: 'AbC_12-xyz',
    })
  })

  it('не принимает чужие кнопки и мусор в данных', () => {
    expect(parseLoginApproval(press({ ...base, data: 'other:abc' }))).toBeNull()
    expect(parseLoginApproval(press({ ...base, data: 'login:' }))).toBeNull()
    expect(parseLoginApproval(press({ ...base, data: 'login:a b' }))).toBeNull()
    expect(parseLoginApproval(press({ ...base, data: undefined }))).toBeNull()
  })

  it('игнорирует групповые чаты, ботов и нажатия без сообщения', () => {
    expect(
      parseLoginApproval(
        press({ ...base, message: { message_id: 7, chat: { id: -1, type: 'group' } } }),
      ),
    ).toBeNull()
    expect(parseLoginApproval(press({ ...base, from: { ...person, is_bot: true } }))).toBeNull()
    expect(parseLoginApproval(press({ ...base, message: undefined }))).toBeNull()
  })

  it('обычное сообщение — не нажатие', () => {
    expect(
      parseLoginApproval(update({ from: person, chat: privateChat, text: '/start x' })),
    ).toBeNull()
  })
})

describe('Кто за числовым id', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const reply = (body: object): void => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(body))))
  }
  const api = new TelegramApi('test-only-not-a-token')

  it('НИК И ИМЯ — НЫНЕШНИЕ; ГРУППА И ЧУЖОЙ ID — НЕ ЧЕЛОВЕК', async () => {
    const chat = { id: 42, type: 'private', username: 'Ira', first_name: 'Ира' }
    reply({ ok: true, result: chat })
    expect(await api.getPerson('42')).toEqual({ username: 'Ira', displayName: 'Ира' })
    expect(await api.getPerson('43')).toBeNull()
    reply({ ok: true, result: { ...chat, type: 'supergroup' } })
    expect(await api.getPerson('42')).toBeNull()
  })

  it('«НЕТ ТАКОГО» — null, ПРОЧИЙ ОТКАЗ — ОШИБКА', async () => {
    reply({ ok: false, description: 'Bad Request: chat not found' })
    expect(await api.getPerson('42')).toBeNull()
    reply({ ok: false, description: 'Too Many Requests: retry after 5' })
    await expect(api.getPerson('42')).rejects.toThrow('getChat')
  })

  it('ОТПРАВИТЕЛЬ — ИЗ СООБЩЕНИЯ ИЛИ НАЖАТИЯ, БОТЫ НЕ В СЧЁТ', () => {
    const from = { ...person, username: 'Ira' }
    expect(senderOf(update({ from, chat: privateChat }))).toEqual({
      userId: '778899',
      username: 'Ira',
    })
    expect(senderOf(update({ from: { ...from, is_bot: true }, chat: privateChat }))).toBeNull()
    expect(senderOf(update(undefined))).toBeNull()
  })
})
