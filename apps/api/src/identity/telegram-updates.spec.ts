import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../common/config/env'
import type { VisitCardService } from '../core/visit-card.service'

import type { DialogBotService } from './dialog-bot.service'
import type { SurveyBotService } from './survey-bot.service'
import type { TelegramUpdate } from './telegram-api'
import type { TelegramBotService } from './telegram-bot.service'
import type { TelegramUsernameService } from './telegram-username.service'
import type { TelegramLoginService } from './telegram-login.service'
import { TelegramUpdatesService } from './telegram-updates.service'

const CARD_URL = 'https://card.example'
const CARD = { text: 'Открыть карту', url: CARD_URL }
const NOW = 1_800_000_000_000

const from = { id: 42, is_bot: false, first_name: 'Данил' }
const chat = { id: 42, type: 'private' }
const start = (text: string, secondsAgo = 1): TelegramUpdate => ({
  update_id: 1,
  message: { from, chat, text, date: NOW / 1_000 - secondsAgo },
})
const pressed: TelegramUpdate = {
  update_id: 2,
  callback_query: { id: 'cb', from, data: 'login:abc', message: { message_id: 7, chat } },
}

describe('Бот: ответ на вход', () => {
  const api = {
    sendMessage: vi.fn(() => Promise.resolve()),
    sendMessageWithButton: vi.fn(() => Promise.resolve()),
    sendMessageWithCard: vi.fn(() => Promise.resolve()),
    answerCallbackQuery: vi.fn(() => Promise.resolve()),
    editMessageText: vi.fn(() => Promise.resolve()),
  }
  const login = { confirm: vi.fn(), approve: vi.fn() }
  const dialogs = { fromShared: vi.fn(() => Promise.resolve()) }
  const ofVenue = vi.fn<VisitCardService['ofVenue']>(() => Promise.resolve(null))
  const updates = new TelegramUpdatesService(
    { enabled: true, api } as unknown as TelegramBotService,
    login as unknown as TelegramLoginService,
    dialogs as unknown as DialogBotService,
    { fromShared: () => Promise.resolve(false) } as unknown as SurveyBotService,
    { remember: vi.fn(() => Promise.resolve()) } as unknown as TelegramUsernameService,
    { ofVenue } as unknown as VisitCardService,
  )

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GUEST_APP_URL', CARD_URL)
    resetEnvCache()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    resetEnvCache()
  })

  it('ПОСЛЕ «ЭТО Я» БОТ САМ ПРЕДЛАГАЕТ КАРТУ: ВТОРОЙ ВХОД ВНУТРИ TELEGRAM НЕ НУЖЕН', async () => {
    login.approve.mockResolvedValue({ text: 'Готово', approved: true })

    await updates.handle(pressed, NOW)

    expect(api.editMessageText).toHaveBeenCalledWith('42', 7, 'Готово', CARD)
  })

  it('попытка не принята — карту не предлагаем', async () => {
    login.approve.mockResolvedValue({ text: 'Ссылка устарела', approved: false })

    await updates.handle(pressed, NOW)

    expect(api.editMessageText).toHaveBeenCalledWith('42', 7, 'Ссылка устарела', undefined)
  })

  it('бота запустили без ссылки — вместо «идите в приложение» кнопка карты', async () => {
    login.confirm.mockResolvedValue({ text: 'Ваша карта', approveData: null, approveLabel: '' })

    await updates.handle(start('/start'), NOW)

    expect(api.sendMessageWithCard).toHaveBeenCalledWith('42', 'Ваша карта', CARD)
  })

  it('QR ДРУГА: «ЗАПУСТИТЬ» С ПРИГЛАШЕНИЕМ — ПРИВЕТСТВИЕ И КАРТА С ТЕМ ЖЕ КОДОМ, ВХОД НЕ ТРОГАЕМ', async () => {
    const venue = '3f6c8a52-6b1e-4d8f-9c2a-7e5b4d3c2a10'

    // Пролежало час (сервер выкладывали) — всё равно отвечаем: приглашение не стареет.
    await updates.handle(start(`/start ${venue}_ref_7KQ2MX4P`, 3_600), NOW)

    expect(login.confirm).not.toHaveBeenCalled()
    expect(api.sendMessageWithCard).toHaveBeenCalledWith(
      '42',
      expect.stringMatching(/пригласили/),
      {
        text: 'Открыть карту',
        url: `${CARD_URL}/?venue=${venue}&ref=7KQ2MX4P`,
      },
    )
  })

  it('ТАБЛИЧКА ЗАВЕДЕНИЯ БЕЗ БАЛЛОВ — БОТ ГОВОРИТ ПРО ОТМЕТКИ, А НЕ ПРО БАЛЛЫ', async () => {
    const table = start('/start 3f6c8a52-6b1e-4d8f-9c2a-7e5b4d3c2a10_src_7KQ2MX4P')
    await updates.handle(table, NOW)
    ofVenue.mockResolvedValue({ isActive: true, needed: 9, withPoints: false })
    await updates.handle(table, NOW)
    // База не ответила — бот всё равно отвечает.
    ofVenue.mockRejectedValue(new Error('нет базы'))
    await updates.handle(table, NOW)

    const texts = (api.sendMessageWithCard.mock.calls as unknown as string[][]).map(([, x]) => x)
    expect(texts).toEqual([
      expect.stringContaining('баллы и подарки'),
      expect.stringContaining('отметки за посещения'),
      expect.stringContaining('баллы и подарки'),
    ])
    expect(texts[1]).not.toContain('балл')
  })

  it('НАЖАЛИ «ЗАПУСТИТЬ» ВО ВРЕМЯ ВЫКЛАДКИ — ОТВЕЧАЕМ; ПРОЛЕЖАЛО БОЛЬШЕ ПЯТИ МИНУТ — МОЛЧИМ', async () => {
    login.confirm.mockResolvedValue({ text: '?', approveData: 'login:abc', approveLabel: 'Это я' })

    await updates.handle(start('/start abc', 60), NOW)
    expect(api.sendMessageWithButton).toHaveBeenCalledTimes(1)

    await updates.handle(start('/start abc', 301), NOW)
    expect(api.sendMessageWithButton).toHaveBeenCalledTimes(1)
  })
})

describe('Бот: запуск сервера', () => {
  it('НАКОПЛЕННОЕ ЗА ПЕРЕЗАПУСК НЕ ВЫБРАСЫВАЕТ: СПРАШИВАЕТ С НАЧАЛА ОЧЕРЕДИ', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    resetEnvCache()
    const asked: (number | null)[] = []
    let finish: (() => void) | undefined
    const api = {
      setMenuButton: () => Promise.resolve(),
      getUpdates: (offset: number | null) => {
        asked.push(offset)
        return new Promise((resolve) => {
          finish = () => {
            resolve([])
          }
        })
      },
    }
    const updates = new TelegramUpdatesService(
      { enabled: true, api } as unknown as TelegramBotService,
      {} as TelegramLoginService,
      {} as DialogBotService,
      {} as SurveyBotService,
      {} as TelegramUsernameService,
      {} as VisitCardService,
    )

    updates.onApplicationBootstrap()
    await Promise.resolve()
    const stopping = updates.onModuleDestroy()
    finish?.()
    await stopping
    vi.unstubAllEnvs()
    resetEnvCache()

    expect(asked).toEqual([null])
  })
})
