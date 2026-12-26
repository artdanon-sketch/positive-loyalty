import { createHmac } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../common/config/env'
import type { PrismaService } from '../core/prisma.service'

import type { GuestAuthService } from './guest-auth.service'
import type { TelegramBotService } from './telegram-bot.service'
import type { TelegramUsernameService } from './telegram-username.service'
import { TelegramLoginService } from './telegram-login.service'
import { inviteWelcome, NEW_GUEST_WELCOME } from './telegram-welcome'

const VENUE = '3f6c8a52-6b1e-4d8f-9c2a-7e5b4d3c2a10'
const CARD = 'https://card.example'

describe('Приветствие по ссылке t.me/<бот>?start=…', () => {
  it('ПРИГЛАШЕНИЕ ДРУГА — КНОПКА КАРТЫ С ТЕМ ЖЕ КОДОМ: ОН НЕ ТЕРЯЕТСЯ ПО ДОРОГЕ', () => {
    const welcome = inviteWelcome(`${VENUE}_ref_7KQ2MX4P`, CARD)

    expect(welcome?.url).toBe(`${CARD}/?venue=${VENUE}&ref=7KQ2MX4P`)
    expect(welcome?.text).toMatch(/пригласили/)
  })

  it('табличка заведения — тот же путь, ключ src; лишний слеш адреса не удваивается', () => {
    expect(inviteWelcome(`${VENUE}_src_7KQ2MX4P`, `${CARD}/`)?.url).toBe(
      `${CARD}/?venue=${VENUE}&src=7KQ2MX4P`,
    )
  })

  it('ПАРАМЕТР ВЛЕЗАЕТ В ПРЕДЕЛ TELEGRAM ДЛЯ start (64 ЗНАКА)', () => {
    expect(`${VENUE}_ref_7KQ2MX4P`.length).toBeLessThanOrEqual(64)
  })

  it('ПОДАРОК ПО ССЫЛКЕ: КНОПКА НЕСЁТ ОДНОРАЗОВЫЙ КЛЮЧ В КАРТУ', () => {
    const welcome = inviteWelcome(`${VENUE}_gift_AbCdEfGhIjKlMnOpQrStUv`, `${CARD}/`)

    expect(welcome?.text).toContain('промокод')
    expect(welcome?.url).toBe(`${CARD}/?venue=${VENUE}&gift=AbCdEfGhIjKlMnOpQrStUv`)
  })

  it('одноразовый код входа и пустой /start — не приглашение: их разбирает вход', () => {
    expect(inviteWelcome('mT3kQ9x_ab-Zp0', CARD)).toBeNull()
    expect(inviteWelcome(null, CARD)).toBeNull()
    expect(inviteWelcome(`${VENUE}_ref_0OOO1111`, CARD)).toBeNull()
  })

  it('адрес карты не настроен — текст без кнопки', () => {
    expect(inviteWelcome(`${VENUE}_ref_7KQ2MX4P`, '')?.url).toBeNull()
  })
})

const BOT = '7777777:AAHfake-token-for-tests-only-0123456789'

const OLD_QR = `${VENUE}_ref_7KQ2MX4P`

const initData = (user: Record<string, unknown>, startParam: string | null = OLD_QR): string => {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000) - 5),
    user: JSON.stringify({ id: 4242, first_name: 'Аня', ...user }),
    ...(startParam === null ? { query_id: 'AAE' } : { start_param: startParam }),
  }
  const checkString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key] ?? ''}`)
    .join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest()
  const params = new URLSearchParams(fields)
  params.set('hash', createHmac('sha256', secret).update(checkString).digest('hex'))
  return params.toString()
}

describe('Новый гость открыл карту мимо чата (старый QR) — бот пишет первым', () => {
  const api = {
    sendMessage: vi.fn(() => Promise.resolve()),
    sendMessageWithCard: vi.fn(() => Promise.resolve()),
  }
  const loginWithTelegram = vi.fn()
  const service = new TelegramLoginService(
    {} as PrismaService,
    { enabled: true, api } as unknown as TelegramBotService,
    { loginWithTelegram } as unknown as GuestAuthService,
    { remember: () => Promise.resolve() } as unknown as TelegramUsernameService,
  )

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('TELEGRAM_BOT_TOKEN', BOT)
    vi.stubEnv('GUEST_APP_URL', CARD)
    resetEnvCache()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    resetEnvCache()
  })

  it('НОВЫЙ И РАЗРЕШИЛ ПИСАТЬ — ОДНО СООБЩЕНИЕ С КНОПКОЙ КАРТЫ: ЧАТ С БОТОМ ПОЯВЛЯЕТСЯ', async () => {
    loginWithTelegram.mockResolvedValue({ isNew: true })

    await service.loginFromMiniApp(initData({ allows_write_to_pm: true }))
    await Promise.resolve()

    expect(api.sendMessageWithCard).toHaveBeenCalledWith('4242', NEW_GUEST_WELCOME, {
      text: 'Открыть карту',
      url: CARD,
    })
  })

  it('уже знакомый гость — молчим: приветствие только при первой встрече', async () => {
    loginWithTelegram.mockResolvedValue({ isNew: false })

    await service.loginFromMiniApp(initData({ allows_write_to_pm: true }))
    await Promise.resolve()

    expect(api.sendMessageWithCard).not.toHaveBeenCalled()
  })

  it('ОТКРЫЛ КНОПКОЙ ИЗ ЧАТА БОТА (НОВЫЙ QR) — ЧАТ УЖЕ ЕСТЬ, ВТОРОГО ПРИВЕТСТВИЯ НЕТ', async () => {
    loginWithTelegram.mockResolvedValue({ isNew: true })

    await service.loginFromMiniApp(initData({ allows_write_to_pm: true }, null))
    await Promise.resolve()

    expect(api.sendMessageWithCard).not.toHaveBeenCalled()
  })

  it('писать не разрешил — не пишем: Telegram всё равно не доставит', async () => {
    loginWithTelegram.mockResolvedValue({ isNew: true })

    await service.loginFromMiniApp(initData({}))
    await Promise.resolve()

    expect(api.sendMessageWithCard).not.toHaveBeenCalled()
  })

  it('TELEGRAM НЕ ОТВЕТИЛ — ВХОД ВСЁ РАВНО УДАЛСЯ', async () => {
    loginWithTelegram.mockResolvedValue({ isNew: true })
    api.sendMessageWithCard.mockRejectedValueOnce(new Error('Forbidden: bot was blocked'))

    await expect(service.loginFromMiniApp(initData({ allows_write_to_pm: true }))).resolves.toEqual(
      { isNew: true },
    )
  })
})
