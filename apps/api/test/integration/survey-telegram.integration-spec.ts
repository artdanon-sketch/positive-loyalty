import { randomBytes } from 'node:crypto'

import type { TestingModule } from '@nestjs/testing'
import type { SurveyGiftsOver } from '@positive/contracts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../../src/common/config/env'
import { LedgerService } from '../../src/core/ledger.service'
import type { PrismaService } from '../../src/core/prisma.service'
import { CardMergeService } from '../../src/identity/card-merge.service'
import { PushService } from '../../src/identity/push.service'
import { SurveySendService } from '../../src/identity/survey-send.service'
import type { TelegramUpdate } from '../../src/identity/telegram-api'
import { TelegramApiFactory } from '../../src/identity/telegram-api.factory'
import { TelegramUpdatesService } from '../../src/identity/telegram-updates.service'
import { VenueBotUpdatesService } from '../../src/identity/venue-bot-updates.service'
import { SurveyAnswersService } from '../../src/surveys/survey-answers.service'
import { SurveyBackgroundService } from '../../src/surveys/survey-background.service'

import {
  addGuest,
  as,
  DAY,
  HOUR,
  network,
  openStand,
  question,
  type Stand,
} from './surveys-context'
import { TelegramStub } from './telegram-stub'

/**
 * Опрос в Telegram на настоящей базе. docs/02, раздел 5.22.
 *
 * Чего боимся: два сообщения одному гостю, ответ не того человека, слова гостя заведению,
 * съеденные опросом, и обещанный подарок, о котором гость так и не узнал.
 */

const SHARED = `1000000001:${'s'.repeat(35)}`
const APP = 'https://card.example.test'
/** 12:00 на Пхукете — слать можно. */
const NOON = new Date(Date.UTC(2027, 0, 12, 5, 0, 0))
const NIGHT = new Date(Date.UTC(2027, 0, 12, 16, 0, 0))

let stand: Stand
let owner: PrismaService
let app: TestingModule
let tg: TelegramStub
let sender: SurveySendService
let background: SurveyBackgroundService
let answers: SurveyAnswersService

beforeAll(async () => {
  process.env['TELEGRAM_BOT_TOKEN'] = SHARED
  process.env['GUEST_APP_URL'] = APP
  stand = await openStand()
  ;({ owner, app } = stand)
  sender = app.get(SurveySendService)
  background = app.get(SurveyBackgroundService)
  answers = app.get(SurveyAnswersService)
}, 60_000)

beforeEach(async () => {
  tg = new TelegramStub()
  tg.install()
  // Фон идёт по всем заведениям базы: опросы соседних тестов уже не должны ему мешать.
  await owner.surveyRecipient.updateMany({
    where: { delivery: 'PENDING' },
    data: { delivery: 'FAILED' },
  })
  await owner.surveyResponse.updateMany({ data: { giftToldAt: new Date() } })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterAll(async () => {
  delete process.env['TELEGRAM_BOT_TOKEN']
  delete process.env['GUEST_APP_URL']
  await stand.close()
})

const newChat = (): string => String(randomBytes(5).readUIntBE(0, 5) + 1)

interface Guest {
  readonly guestId: string
  readonly chatId: string
}

/** Гость с привязанным Telegram; чат с ботом — его же номер. */
const guestOf = async (tenantIds: readonly string[], locale = 'ru'): Promise<Guest> => {
  const guestId = await addGuest(owner, tenantIds)
  await owner.guest.update({ where: { id: guestId }, data: { locale } })
  const chatId = newChat()
  await owner.guestIdentity.create({ data: { guestId, provider: 'TELEGRAM', externalId: chatId } })
  return { guestId, chatId }
}

const venue = async (name = 'Kefir'): Promise<string> => {
  const { tenantId } = (await network(owner, 1)).venues[0]!
  await owner.tenant.update({ where: { id: tenantId }, data: { brandName: name } })
  return tenantId
}

const multi = {
  kind: 'MULTI' as const,
  allowOwn: true,
  texts: { ru: 'Что понравилось?' },
  options: [
    { id: 1, texts: { ru: 'Кухня' } },
    { id: 2, texts: { ru: 'Музыка' } },
  ],
}
const rating = { kind: 'RATING' as const, allowOwn: false, texts: { ru: 'Оцените' }, options: [] }

interface Setup {
  readonly questions?: ReadonlyArray<{
    kind: 'SINGLE' | 'MULTI' | 'RATING'
    allowOwn: boolean
    texts: Record<string, string>
    options: Array<{ id: number; texts: Record<string, string> }>
  }>
  readonly limit?: number | null
  readonly over?: SurveyGiftsOver
  readonly status?: 'RUNNING' | 'DRAFT'
}

const survey = async (
  tenantId: string,
  guests: readonly Guest[],
  {
    questions = [question('Понравилось?'), question('Придёте ещё?')],
    limit = 10,
    over = 'KEEP_ASKING',
    status = 'RUNNING',
  }: Setup = {},
): Promise<string> => {
  const { id } = await owner.survey.create({
    data: {
      tenantId,
      venuesTotal: 1,
      title: 'Опрос',
      status,
      audience: {},
      startsAt: new Date(NOON.getTime() - DAY),
      endsAt: new Date(NOON.getTime() + 30 * DAY),
      giftPoints: limit === null ? null : 5_000,
      giftLimit: limit,
      giftsOver: over,
      questions: { create: questions.map((item, position) => ({ ...item, position })) },
      tenants: { create: { tenantId } },
    },
    select: { id: true },
  })
  await owner.surveyRecipient.createMany({
    data: guests.map(({ guestId }) => ({ surveyId: id, guestId, tenantId })),
  })
  return id
}

const update = (event: TelegramUpdate): Promise<void> =>
  app.get(TelegramUpdatesService).handle(event)
const press = (chatId: string, label: string): Promise<void> =>
  update(tg.press(tg.last(chatId), label))

const recipient = (surveyId: string, guestId: string) =>
  owner.surveyRecipient.findFirstOrThrow({ where: { surveyId, guestId } })
const response = (surveyId: string, guestId: string) =>
  owner.surveyResponse.findFirst({ where: { surveyId, guestId, slot: 'LIVE' } })
const balance = async (tenantId: string, guestId: string): Promise<number> =>
  (await owner.membership.findFirstOrThrow({ where: { tenantId, guestId } })).pointsBalance
const labels = (chatId: string): string[] => tg.last(chatId).buttons.map((item) => item.text)

/** Опрос с одним гостем, и он уже получил первое сообщение. */
const invited = async (setup: Setup = {}) => {
  const tenantId = await venue()
  const guest = await guestOf([tenantId])
  const surveyId = await survey(tenantId, [guest], setup)
  await sender.tick(NOON)
  return { tenantId, surveyId, ...guest }
}

describe('Опрос в Telegram: отправка', () => {
  it('приходит от имени заведения, с подарком, вопросом и «Не хочу отвечать»', async () => {
    const { surveyId, guestId, chatId } = await invited()

    const message = tg.last(chatId)
    expect(message.text).toBe(
      'Kefir\nОтветьте на 2 вопроса и получите 50 баллов. Это ฿50 скидки.\n\nВопрос 1 из 2\nПонравилось?',
    )
    expect(message.bold).toEqual(['Kefir', 'Понравилось?'])
    expect(labels(chatId)).toEqual(['Да', 'Нет', 'Не хочу отвечать'])
    expect(await recipient(surveyId, guestId)).toMatchObject({
      delivery: 'SENT',
      channel: 'TELEGRAM',
      telegramMessageId: message.id,
    })
  })

  it('ПОВТОРНЫЙ ПРОХОД И ВТОРОЙ СЕРВЕР ВТОРОГО СООБЩЕНИЯ НЕ ШЛЮТ', async () => {
    const tenantId = await venue()
    const guests = await Promise.all([1, 2, 3, 4].map(() => guestOf([tenantId])))
    await survey(tenantId, guests)
    const second = await openStand()
    try {
      await Promise.all([sender.tick(NOON), second.app.get(SurveySendService).tick(NOON)])
      await sender.tick(NOON)
    } finally {
      await second.close()
      process.env['SURVEYS_ENABLED'] = '1'
      resetEnvCache()
    }

    for (const { chatId } of guests) {
      expect(tg.in(chatId)).toHaveLength(1)
    }
  }, 60_000)

  it('СЕРВЕР УПАЛ МЕЖДУ ОТПРАВКОЙ И ЗАПИСЬЮ: ПОВТОРА НЕТ, А КНОПКИ РАБОТАЮТ', async () => {
    const tenantId = await venue()
    const guest = await guestOf([tenantId])
    const surveyId = await survey(tenantId, [guest])
    // Сообщение ушло, а от записи осталась только отметка «взят».
    tg.afterSend = () => {
      throw new Error('процесс убит')
    }
    await sender.tick(NOON)
    tg.afterSend = null
    await owner.surveyRecipient.updateMany({
      where: { surveyId },
      data: { delivery: 'PENDING', claimedAt: NOON, error: null, channel: null },
    })
    await owner.surveyChat.deleteMany({ where: { surveyId } })

    await sender.tick(new Date(NOON.getTime() + 60_000))
    expect(tg.in(guest.chatId)).toHaveLength(1)
    await sender.tick(new Date(NOON.getTime() + 11 * 60_000))
    expect(tg.in(guest.chatId)).toHaveLength(1)
    expect((await recipient(surveyId, guest.guestId)).delivery).toBe('FAILED')

    await press(guest.chatId, 'Да')
    expect(tg.last(guest.chatId).text).toContain('Вопрос 2 из 2')
  })

  it('ночью молчит, утром шлёт', async () => {
    const tenantId = await venue()
    const guest = await guestOf([tenantId])
    await survey(tenantId, [guest])

    await sender.tick(NIGHT)
    expect(tg.in(guest.chatId)).toHaveLength(0)
    await sender.tick(new Date(NIGHT.getTime() + 11 * HOUR))
    expect(tg.in(guest.chatId)).toHaveLength(1)
  })

  it('ПЕРЕД ОТПРАВКОЙ ПРОВЕРЯЕТ ЕЩЁ РАЗ: ОТКАЗ, СТОП, ОТВЕТ, ПРЕДЕЛ, КАНАЛ', async () => {
    const tenantId = await venue()
    const guests = await Promise.all([1, 2, 3, 4, 5].map(() => guestOf([tenantId])))
    const [optedOut, stopped, answered, tired, gone] = guests as [Guest, Guest, Guest, Guest, Guest]
    const surveyId = await survey(tenantId, guests)
    await owner.guest.update({ where: { id: optedOut.guestId }, data: { surveysOptOut: true } })
    await owner.guestDialog.create({
      data: {
        tenantId,
        guestId: stopped.guestId,
        stoppedAt: NOON,
        lastMessageAt: NOON,
        lastAuthor: 'GUEST',
      },
    })
    await answers.answer(answered.guestId, surveyId, { position: 0, optionIds: [1] }, NOON)
    for (let i = 0; i < 4; i += 1) {
      const other = await survey(tenantId, [tired])
      await owner.surveyRecipient.updateMany({
        where: { surveyId: other },
        data: { delivery: 'SENT', sentAt: new Date(NOON.getTime() - DAY) },
      })
    }
    await owner.guestIdentity.deleteMany({ where: { guestId: gone.guestId } })

    await sender.tick(NOON)

    expect(tg.messages).toHaveLength(0)
    const delivery = async (guest: Guest) => (await recipient(surveyId, guest.guestId)).delivery
    expect(await Promise.all(guests.map(delivery))).toEqual([
      'SKIPPED_OPTED_OUT',
      'SKIPPED_OPTED_OUT',
      'SKIPPED_ANSWERED',
      'SKIPPED_FATIGUE',
      'SKIPPED_NO_CHANNEL',
    ])
  })

  it('TELEGRAM ПРОСИТ ПОДОЖДАТЬ — ГОСТЬ ОСТАЁТСЯ В ОЧЕРЕДИ; ЗАКРЫЛ БОТА — НЕ ДОШЛО', async () => {
    const tenantId = await venue()
    const guest = await guestOf([tenantId])
    const surveyId = await survey(tenantId, [guest])

    tg.refuse = { method: 'sendMessage', reason: 'Too Many Requests: retry after 5' }
    await sender.tick(NOON)
    expect(await recipient(surveyId, guest.guestId)).toMatchObject({
      delivery: 'PENDING',
      claimedAt: null,
    })

    tg.refuse = { method: 'sendMessage', reason: 'Forbidden: bot was blocked by the user' }
    await sender.tick(NOON)
    expect(await recipient(surveyId, guest.guestId)).toMatchObject({
      delivery: 'FAILED',
      channel: 'TELEGRAM',
    })
  })

  it('свой бот заведения — первым, уведомление — когда Telegram нет', async () => {
    const tenantId = await venue()
    const own = await guestOf([tenantId])
    const phone = await addGuest(owner, [tenantId])
    const token = `1:${tenantId}`
    await owner.venueBot.create({ data: { tenantId, token, username: `b${tenantId}` } })
    await owner.venueBotChat.create({
      data: { tenantId, guestId: own.guestId, chatId: own.chatId },
    })
    const surveyId = await survey(tenantId, [own, { guestId: phone, chatId: '' }])
    const push = app.get(PushService)
    vi.spyOn(push, 'reachable').mockImplementation((_tx, ids) =>
      Promise.resolve(ids.filter((id) => id === phone)),
    )
    const pushed = vi.spyOn(push, 'sendToGuest').mockResolvedValue(null)

    await sender.tick(NOON)

    expect(tg.last(own.chatId).bot).toBe(token)
    expect((await recipient(surveyId, own.guestId)).channel).toBe('VENUE_BOT')
    expect(pushed).toHaveBeenCalledWith(phone, {
      title: 'Kefir',
      body: 'Ответьте на 2 вопроса и получите 50 баллов. Это ฿50 скидки.',
      url: `/?venue=${tenantId}&survey=${surveyId}`,
    })

    // Кнопки под сообщением бота заведения приходят ему же.
    const api = app.get(TelegramApiFactory).for(token)
    await app.get(VenueBotUpdatesService).handle(tenantId, api, tg.press(tg.last(own.chatId), 'Да'))
    expect(tg.last(own.chatId).text).toContain('Вопрос 2 из 2')
  })

  it('У КАЖДОГО БОТА СВОИ НОМЕРА СООБЩЕНИЙ: СЛОВА ОДНОМУ НЕ СТАНОВЯТСЯ ОТВЕТОМ ДРУГОМУ', async () => {
    const [kefir, nuki] = [await venue('Kefir'), await venue('ThaiNuki')]
    const guest = await guestOf([kefir, nuki])
    for (const tenantId of [kefir, nuki]) {
      await owner.venueBot.create({
        data: { tenantId, token: `1:${tenantId}`, username: `b${tenantId}` },
      })
      await owner.venueBotChat.create({ data: { tenantId, ...guest } })
    }
    const surveyId = await survey(kefir, [guest], { questions: [multi] })
    await sender.tick(NOON)
    const { id } = tg.last(guest.chatId)
    const reply = (tenantId: string, text: string) =>
      app
        .get(VenueBotUpdatesService)
        .handle(
          tenantId,
          app.get(TelegramApiFactory).for(`1:${tenantId}`),
          tg.says(guest.chatId, text, id),
        )

    await owner.guestDialog.create({
      data: {
        tenantId: nuki,
        guestId: guest.guestId,
        lastMessageAt: new Date(),
        lastAuthor: 'GUEST',
      },
    })
    await reply(nuki, 'Буду в семь')
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(0)
    expect(
      await owner.guestDialogMessage.count({ where: { tenantId: nuki, text: 'Буду в семь' } }),
    ).toBe(1)

    // Отвечает — значит, бот снова не заблокирован.
    await owner.venueBotChat.updateMany({
      where: { tenantId: kefir },
      data: { blockedAt: new Date() },
    })
    await reply(kefir, 'Вид на море')
    expect(await owner.surveyAnswer.findFirstOrThrow({ where: { surveyId } })).toMatchObject({
      text: 'Вид на море',
    })
    expect(
      (await owner.venueBotChat.findFirstOrThrow({ where: { tenantId: kefir } })).blockedAt,
    ).toBeNull()
  })

  it('выключатель останавливает приглашения', async () => {
    const tenantId = await venue()
    const guest = await guestOf([tenantId])
    await survey(tenantId, [guest])
    process.env['SURVEYS_ENABLED'] = '0'
    resetEnvCache()
    try {
      await sender.tick(NOON)
    } finally {
      process.env['SURVEYS_ENABLED'] = '1'
      resetEnvCache()
    }
    expect(tg.messages).toHaveLength(0)
  })
})

describe('Опрос в Telegram: ответы', () => {
  it('ДО КОНЦА — В ОДНОМ СООБЩЕНИИ, БАЛЛЫ ОДИН РАЗ, И ФОН О НИХ УЖЕ НЕ ПИШЕТ', async () => {
    const { tenantId, surveyId, guestId, chatId } = await invited()

    await press(chatId, 'Да')
    expect(tg.last(chatId)).toMatchObject({ bold: ['Придёте ещё?'] })
    expect(labels(chatId)).toEqual(['Да', 'Нет'])
    const second = tg.press(tg.last(chatId), 'Нет')
    await Promise.all([update(second), update(second)])
    await update(second)

    expect(tg.in(chatId)).toHaveLength(1)
    expect(tg.last(chatId).text).toBe(
      'Спасибо за ответ 💛\nВам 50 баллов в Kefir. Они уже на карте.',
    )
    expect(tg.last(chatId).buttons).toEqual([{ text: 'Открыть карту', web_app: { url: APP } }])
    expect(await balance(tenantId, guestId)).toBe(5_000)
    expect((await response(surveyId, guestId))?.giftToldAt).not.toBeNull()
  })

  it('ДВА БЫСТРЫХ НАЖАТИЯ — ОДИН ОТВЕТ; СТАРАЯ КНОПКА ПОКАЗЫВАЕТ ТЕКУЩИЙ ВОПРОС', async () => {
    const { surveyId, guestId, chatId } = await invited()
    const yes = tg.press(tg.last(chatId), 'Да')
    const no = tg.press(tg.last(chatId), 'Нет')

    await Promise.all([update(yes), update(no)])
    await update(yes)

    expect(tg.last(chatId).text).toContain('Вопрос 2 из 2')
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(1)
    expect((await response(surveyId, guestId))?.position).toBe(1)
  })

  it('несколько вариантов: отметки, «Готово» без отметок не принимается', async () => {
    const { surveyId, chatId } = await invited({ questions: [multi, rating] })

    await press(chatId, 'Готово')
    expect(tg.toasts.at(-1)).toBe('Отметьте хотя бы один вариант')

    const mark = tg.press(tg.last(chatId), 'Кухня')
    await update(mark)
    await update(mark)
    expect(labels(chatId)).toContain('✓ Кухня')
    await press(chatId, 'Музыка')
    await press(chatId, '✓ Кухня')
    expect(labels(chatId)).toEqual([
      'Кухня',
      '✓ Музыка',
      'Свой ответ',
      'Готово',
      'Не хочу отвечать',
    ])
    await press(chatId, 'Готово')

    expect(labels(chatId)).toEqual(['1', '2', '3', '4', '5'])
    expect(await owner.surveyAnswer.findFirstOrThrow({ where: { surveyId } })).toMatchObject({
      optionIds: [2],
    })
  })

  it('СВОЙ ОТВЕТ — ТОЛЬКО ОТВЕТОМ НА СООБЩЕНИЕ БОТА, ОСТАЛЬНОЕ УХОДИТ ЗАВЕДЕНИЮ', async () => {
    const { tenantId, surveyId, guestId, chatId } = await invited({ questions: [multi, rating] })
    await owner.guestDialog.create({
      data: { tenantId, guestId, lastMessageAt: new Date(), lastAuthor: 'GUEST' },
    })
    const first = tg.last(chatId)
    await press(chatId, 'Кухня')
    await press(chatId, 'Свой ответ')
    const prompt = tg.last(chatId)
    expect(prompt).toMatchObject({ text: 'Напишите ответ одним сообщением', forceReply: true })

    // Без жеста «Ответить» — это сообщение заведению.
    await update(tg.says(chatId, 'Буду в семь'))
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(0)
    const inbox = () =>
      owner.guestDialogMessage.findMany({ where: { tenantId, guestId, author: 'GUEST' } })
    expect((await inbox()).map((row) => row.text)).toEqual(['Буду в семь'])

    // Длинный и бессловесный — просим ещё раз, а не теряем.
    await update(tg.says(chatId, 'я'.repeat(501), prompt.id))
    expect(tg.last(chatId).text).toContain('слишком длинный')
    await update(tg.says(chatId, undefined, tg.last(chatId).id))
    expect(tg.last(chatId).text).toContain('Нужен ответ словами')

    const own = tg.says(chatId, 'Вид на море', prompt.id)
    await update(own)
    expect(await owner.surveyAnswer.findFirstOrThrow({ where: { surveyId } })).toMatchObject({
      optionIds: [1],
      text: 'Вид на море',
    })
    expect(first.buttons).toEqual([])
    expect(tg.last(chatId).text).toContain('Вопрос 2 из 2')

    // Telegram принёс то же обновление ещё раз.
    const before = tg.in(chatId).length
    await update(own)
    expect(tg.in(chatId)).toHaveLength(before)
    expect(await inbox()).toHaveLength(1)

    // Опрос ушёл вперёд: ответ на старую просьбу — уже сообщение заведению.
    await update(tg.says(chatId, 'И ещё спасибо', prompt.id))
    expect((await inbox()).map((row) => row.text)).toContain('И ещё спасибо')
  })

  it('упали после ответа, но до следующего вопроса: повтор обновления его пришлёт', async () => {
    const { surveyId, chatId } = await invited({ questions: [multi, rating] })
    await press(chatId, 'Свой ответ')
    const own = tg.says(chatId, 'Вид', tg.last(chatId).id)
    tg.refuse = { method: 'sendMessage', reason: 'Bad Gateway' }
    await update(own)
    tg.refuse = null

    await update(own)

    expect(tg.last(chatId).text).toContain('Вопрос 2 из 2')
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(1)
  })

  it('«Не хочу отвечать» → «Больше не присылать» → «Снова присылать»', async () => {
    const { surveyId, guestId, chatId } = await invited()
    const optOut = async () =>
      (await owner.guest.findUniqueOrThrow({ where: { id: guestId } })).surveysOptOut

    await press(chatId, 'Не хочу отвечать')
    expect(tg.last(chatId).text).toBe('Хорошо, в этот раз не спрашиваем.')
    expect((await response(surveyId, guestId))?.declinedAt).not.toBeNull()
    await press(chatId, 'Больше не присылать опросы')
    expect(await optOut()).toBe(true)
    expect(tg.last(chatId).text).toBe('Опросов больше не будет.')
    await press(chatId, 'Снова присылать опросы')
    expect(await optOut()).toBe(false)
  })

  it('ПОДАРКИ КОНЧИЛИСЬ ПОСРЕДИ ОПРОСА: ГОСТЬ УЗНАЁТ ДО ОТВЕТА И РЕШАЕТ САМ', async () => {
    const { tenantId, surveyId, guestId, chatId } = await invited({ limit: 1 })
    const rival = await guestOf([tenantId])
    await owner.surveyRecipient.create({ data: { surveyId, tenantId, guestId: rival.guestId } })
    await answers.answer(rival.guestId, surveyId, { position: 0, optionIds: [1] })

    await press(chatId, 'Да')
    expect(tg.last(chatId).text).toContain('уже получил другой гость')
    expect(await response(surveyId, guestId)).toBeNull()

    await press(chatId, 'Не сейчас')
    expect(labels(chatId)).toEqual(['Ответить'])
    await press(chatId, 'Ответить')
    expect(tg.last(chatId).text).toContain('Ответьте на 2 вопроса, это быстро.')
    await press(chatId, 'Да')
    await press(chatId, 'Да')

    expect(tg.last(chatId).text).toBe('Спасибо за ответ 💛')
    expect(await balance(tenantId, guestId)).toBe(0)
  })

  it('ПОДАРКИ РАЗОБРАЛИ ДО ПРИГЛАШЕНИЯ: ЗОВЁМ БЕЗ НИХ И НИЧЕГО НЕ ОБЕЩАЕМ', async () => {
    const tenantId = await venue()
    const [rival, guest] = [await guestOf([tenantId]), await guestOf([tenantId])]
    const surveyId = await survey(tenantId, [rival, guest], { limit: 1 })
    await answers.answer(rival.guestId, surveyId, { position: 0, optionIds: [1] }, NOON)

    await sender.tick(NOON)
    expect(tg.last(guest.chatId).text).toContain('Ответьте на 2 вопроса, это быстро.')
    await press(guest.chatId, 'Да')
    expect(tg.last(guest.chatId).text).toContain('Вопрос 2 из 2')
  })

  it('ОСТАНОВЛЕН: НОВОГО НЕ ПУСКАЕТ, НАЧАВШИЙ ДОПИСЫВАЕТ', async () => {
    const tenantId = await venue()
    const [begun, late] = [await guestOf([tenantId]), await guestOf([tenantId])]
    const surveyId = await survey(tenantId, [begun, late])
    await sender.tick(NOON)
    await press(begun.chatId, 'Да')
    await owner.survey.update({
      where: { id: surveyId },
      data: { status: 'STOPPED', closedAt: new Date() },
    })

    await press(late.chatId, 'Да')
    expect(tg.last(late.chatId).text).toBe('Этот опрос уже закончился. Спасибо, что откликнулись!')
    await press(begun.chatId, 'Да')
    expect(await balance(tenantId, begun.guestId)).toBe(5_000)
  })

  it('ПОЛОВИНА В TELEGRAM, ПОЛОВИНА В ПРИЛОЖЕНИИ: ПОДАРОК ОДИН, СТАРАЯ КНОПКА ГОВОРИТ СПАСИБО', async () => {
    const { tenantId, surveyId, guestId, chatId } = await invited()
    await press(chatId, 'Да')
    const old = tg.press(tg.last(chatId), 'Да')
    await answers.answer(guestId, surveyId, { position: 1, optionIds: [2] })

    await update(old)

    expect(tg.last(chatId).text).toContain('Спасибо за ответ')
    expect(await balance(tenantId, guestId)).toBe(5_000)
  })

  it('ЧУЖОЙ АККАУНТ TELEGRAM НИ НА ЧТО НЕ ОТВЕЧАЕТ', async () => {
    const { tenantId, surveyId, chatId } = await invited()
    const stranger = await guestOf([tenantId])
    const message = tg.last(chatId)

    await update(tg.press(message, 'Да', stranger.chatId))
    await update(tg.press(message, 'Да', newChat()))

    expect(tg.toasts).toEqual([
      'Этот опрос пришёл другому гостю',
      'Этот опрос пришёл другому гостю',
    ])
    expect(await owner.surveyResponse.count({ where: { surveyId } })).toBe(0)
    expect(message.text).toContain('Вопрос 1 из 2')
  })

  it('КАРТЫ СЛИЛИ ПОСРЕДИ ОПРОСА: ОТМЕТКИ И ПРОСЬБА ОТВЕТИТЬ ИДУТ ЗА ГОСТЕМ', async () => {
    const { tenantId, surveyId, guestId, chatId } = await invited({ questions: [multi, rating] })
    await press(chatId, 'Музыка')
    await press(chatId, 'Свой ответ')
    const prompt = tg.last(chatId)
    const survivorId = await addGuest(owner, [tenantId])
    const identity = await owner.guestIdentity.findFirstOrThrow({ where: { guestId } })
    await app.get(CardMergeService).confirm({
      survivorId,
      absorbedId: guestId,
      identityId: identity.id,
      provider: 'TELEGRAM',
    })

    await update(tg.says(chatId, 'Вид', prompt.id))

    expect(await owner.surveyAnswer.findFirstOrThrow({ where: { surveyId } })).toMatchObject({
      guestId: survivorId,
      optionIds: [2],
      text: 'Вид',
    })
    await press(chatId, '5')
    expect(await balance(tenantId, survivorId)).toBe(5_000)
  })

  it('кнопка с чужим вариантом и мусор вместо номера ничего не ломают', async () => {
    const { surveyId, chatId } = await invited()
    const message = tg.last(chatId)

    await update(tg.pressData(message, `sv:${surveyId}:0:o77`))
    expect(tg.toasts.at(-1)).toBe('Не получилось. Попробуйте ещё раз чуть позже.')
    await update(tg.pressData(message, 'sv:нет:0:o1'))
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(0)
  })

  it('опрос не переведён целиком — весь на исходном; переведён — на языке гостя', async () => {
    const tenantId = await venue()
    const [english, half] = [await guestOf([tenantId], 'en'), await guestOf([tenantId], 'en')]
    const both = {
      ...question('Да?'),
      texts: { ru: 'Да?', en: 'Yes?' },
      options: [
        { id: 1, texts: { ru: 'Да', en: 'Yes' } },
        { id: 2, texts: { ru: 'Нет', en: 'No' } },
      ],
    }
    await survey(tenantId, [english], { questions: [both] })
    await survey(tenantId, [half], { questions: [both, question('Ещё?')] })
    await sender.tick(NOON)

    expect(tg.last(english.chatId).text).toContain('Question 1 of 1\nYes?')
    expect(tg.last(half.chatId).text).toContain('Вопрос 1 из 2\nДа?')
  })
})

describe('Опрос в Telegram: подарок позже ответа', () => {
  it('ОБЕЩАЛИ «ЧУТЬ ПОЗЖЕ» — НАПИСАЛИ ОДИН РАЗ, КОГДА ВЫДАЛИ', async () => {
    const { tenantId, guestId, chatId } = await invited({ questions: [question('Да?')] })
    vi.spyOn(app.get(LedgerService), 'grant').mockRejectedValueOnce(new Error('база занята'))

    await press(chatId, 'Да')
    expect(tg.last(chatId).text).toContain('придёт чуть позже')

    const issued = new Date(NOON.getTime() + HOUR)
    await background.tick(issued)
    expect(await balance(tenantId, guestId)).toBe(5_000)
    await sender.tick(issued)
    expect(tg.in(chatId)).toHaveLength(1)

    const later = new Date(issued.getTime() + 3 * 60_000)
    tg.refuse = { method: 'sendMessage', reason: 'Too Many Requests: retry after 5' }
    await sender.tick(later)
    tg.refuse = null
    await sender.tick(later)
    await sender.tick(later)
    expect(tg.in(chatId)).toHaveLength(2)
    expect(tg.last(chatId).text).toBe(
      'Kefir\nПодарок за ваш ответ на опрос: 50 баллов. Он уже на карте.',
    )
  })
})

describe('Проба опроса', () => {
  const draftTest = async () => {
    const { venues } = await network(owner, 1)
    const { tenantId, staffId } = venues[0]!
    await owner.tenant.update({ where: { id: tenantId }, data: { brandName: 'Kefir' } })
    const surveyId = await survey(tenantId, [], { status: 'DRAFT' })
    const link = await as(stand, tenantId, 'MANAGER', staffId)('post', `/${surveyId}/test`)
    expect(link.status).toBe(200)
    const { url } = link.body as { url: string }
    return { tenantId, staffId, surveyId, code: new URL(url).searchParams.get('start') ?? '', url }
  }

  it('МЕНЕДЖЕР ПРОХОДИТ ЧЕРНОВИК КАК ГОСТЬ: НИ ОТВЕТА, НИ ПОДАРКА', async () => {
    const { tenantId, surveyId, code, url } = await draftTest()
    expect(url).toMatch(/^https:\/\/t\.me\/guest_test_bot\?start=[\w-]{64}$/)
    const staff = await guestOf([])

    await update(tg.says(staff.chatId, `/start ${code}`))
    expect(tg.last(staff.chatId).text).toMatch(/Проба: в итоги не попадёт, подарка не будет$/)
    expect(tg.last(staff.chatId).text).toContain('получите 50 баллов')
    const yes = tg.press(tg.last(staff.chatId), 'Да')
    await update(yes)
    await update(yes)
    expect(tg.last(staff.chatId).text).toContain('Вопрос 2 из 2')
    await press(staff.chatId, 'Да')
    expect(tg.last(staff.chatId).text).toContain('Вам 50 баллов в Kefir')

    expect(await owner.surveyResponse.count({ where: { surveyId } })).toBe(0)
    expect(await owner.ledgerEntry.count({ where: { tenantId } })).toBe(0)
    expect((await owner.survey.findUniqueOrThrow({ where: { id: surveyId } })).giftsTaken).toBe(0)

    // Ссылку открыли ещё раз — проба с начала.
    await update(tg.says(staff.chatId, `/start ${code}`))
    expect(tg.last(staff.chatId).text).toContain('Вопрос 1 из 2')
  })

  it('отказ в пробе настоящих настроек не меняет', async () => {
    const { code } = await draftTest()
    const staff = await guestOf([])
    await update(tg.says(staff.chatId, `/start ${code}`))
    await press(staff.chatId, 'Не хочу отвечать')
    await press(staff.chatId, 'Больше не присылать опросы')

    expect(
      (await owner.guest.findUniqueOrThrow({ where: { id: staff.guestId } })).surveysOptOut,
    ).toBe(false)
  })

  it('без карты, с чужой подписью и со старой ссылкой — словами, а не молчанием', async () => {
    const { code } = await draftTest()
    const nobody = newChat()
    await update(tg.says(nobody, `/start ${code}`))
    expect(tg.last(nobody).text).toContain('сначала откройте свою карту')

    const staff = await guestOf([])
    const forged = `${code.slice(0, -4)}${code.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`
    await update(tg.says(staff.chatId, `/start ${forged}`))
    expect(tg.last(staff.chatId).text).toContain('Ссылка на пробу устарела')
    await app
      .get(TelegramUpdatesService)
      .handle(tg.says(staff.chatId, `/start ${code}`), Date.now() + 3 * HOUR)
    expect(tg.last(staff.chatId).text).toContain('Ссылка на пробу устарела')
  })

  it('ЧЕРНОВИК С ПРОБОЙ ПРАВИТСЯ, А КНОПКИ ПРЕЖНЕЙ ВЕРСИИ УСТАРЕВАЮТ', async () => {
    const { tenantId, staffId, surveyId, code } = await draftTest()
    const staff = await guestOf([])
    await update(tg.says(staff.chatId, `/start ${code}`))
    const call = as(stand, tenantId, 'MANAGER', staffId)
    const view = (await call('get', `/${surveyId}`)).body as Record<string, unknown>

    const saved = await call('put', `/${surveyId}`, {
      ...Object.fromEntries(
        ['title', 'sourceLocale', 'questions', 'audience', 'sendMode', 'gift', 'giftsOver'].map(
          (key) => [key, view[key]],
        ),
      ),
      startsAt: null,
      endsAt: view['endsAt'],
      venueIds: [tenantId],
      version: view['version'],
    })
    expect(saved.status).toBe(200)

    await press(staff.chatId, 'Да')
    expect(tg.toasts.at(-1)).toContain('Ссылка на пробу устарела')
  })

  it('недописанный опрос на пробу не уходит; чужое заведение его не видит', async () => {
    const [mine, other] = [
      (await network(owner, 1)).venues[0]!,
      (await network(owner, 1)).venues[0]!,
    ]
    const empty = await survey(mine.tenantId, [], { status: 'DRAFT', questions: [] })
    const bad = await as(stand, mine.tenantId, 'MANAGER', mine.staffId)('post', `/${empty}/test`)
    expect(bad.status).toBe(400)
    const alien = await as(stand, other.tenantId, 'OWNER', other.staffId)('post', `/${empty}/test`)
    expect(alien.status).toBe(404)
    const { id: cashierId } = await owner.staff.create({
      data: { tenantId: mine.tenantId, role: 'CASHIER', displayName: 'Кассир' },
    })
    const cashier = await as(stand, mine.tenantId, 'CASHIER', cashierId)('post', `/${empty}/test`)
    expect(cashier.status).toBe(403)
  })
})

describe('Соседи опроса в общем боте', () => {
  it('ВХОД ЧЕРЕЗ TELEGRAM И ОБЫЧНЫЕ СЛОВА РАБОТАЮТ КАК РАНЬШЕ', async () => {
    const { tenantId, guestId, chatId } = await invited()
    await owner.guestDialog.create({
      data: { tenantId, guestId, lastMessageAt: new Date(), lastAuthor: 'GUEST' },
    })

    await update(tg.says(chatId, '/start нетакогокода'))
    expect(tg.last(chatId).text).not.toContain('проб')
    const before = tg.last(chatId)
    await update(tg.pressData(before, 'login:abc'))
    expect(tg.last(chatId).text).not.toContain('Вопрос')

    // Ответ на сам вопрос, который слов не ждёт, — сообщение заведению, как и любое другое.
    await update(tg.says(chatId, 'Спасибо, вкусно', tg.in(chatId)[0]?.id))
    expect(await owner.guestDialogMessage.count({ where: { tenantId, guestId } })).toBe(1)
  })
})
