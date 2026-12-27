import { createHmac, randomBytes } from 'node:crypto'

import type { TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { BroadcastSendService } from '../../src/admin/broadcast-send.service'
import { resetEnvCache } from '../../src/common/config/env'
import type { PrismaService } from '../../src/core/prisma.service'
import { DialogService } from '../../src/identity/dialog.service'
import { SurveySendService } from '../../src/identity/survey-send.service'
import type { TelegramUpdate } from '../../src/identity/telegram-api'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { TelegramUpdatesService } from '../../src/identity/telegram-updates.service'

import { addGuest, DAY, network, openStand, question, type Stand } from './surveys-context'
import { TelegramStub } from './telegram-stub'

/**
 * Переезд гостей в нового бота на настоящей базе. docs/02, раздел 1.3.4.
 *
 * Чего боимся: гость в новом боте получает пустую карту; сообщение не приходит вовсе или
 * приходит дважды; старый QR друга, промокод или вход теряются по дороге.
 */

const OLD = `1000000001:${'s'.repeat(35)}`
const NEW = `2000000002:${'n'.repeat(35)}`
const APP = 'https://card.example.test'
const NOON = new Date(Date.UTC(2027, 0, 12, 5, 0, 0))

let stand: Stand
let owner: PrismaService
let app: TestingModule
let tg: TelegramStub
/** Кто нажал «Начать» в новом боте. */
let moved: Set<string>

beforeAll(async () => {
  process.env['TELEGRAM_BOT_TOKEN'] = OLD
  process.env['TELEGRAM_BOT_TOKEN_NEW'] = NEW
  process.env['GUEST_APP_URL'] = APP
  stand = await openStand()
  ;({ owner, app } = stand)
}, 60_000)

beforeEach(async () => {
  tg = new TelegramStub()
  tg.names.set(OLD, 'old_test_bot').set(NEW, 'new_test_bot')
  moved = new Set()
  tg.notStarted = (bot, chatId) => bot === NEW && !moved.has(chatId)
  tg.install()
  await owner.surveyRecipient.updateMany({
    where: { delivery: 'PENDING' },
    data: { delivery: 'FAILED' },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})
afterAll(async () => {
  delete process.env['TELEGRAM_BOT_TOKEN']
  delete process.env['TELEGRAM_BOT_TOKEN_NEW']
  delete process.env['GUEST_APP_URL']
  await stand.close()
  resetEnvCache()
})

const newChat = (): string => String(randomBytes(5).readUIntBE(0, 5) + 1)

const initData = (token: string, telegramId: string, extra: Record<string, unknown> = {}) => {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: Number(telegramId), first_name: 'Аня', ...extra }),
  }
  const check = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key] ?? ''}`)
    .join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  return new URLSearchParams({
    ...fields,
    hash: createHmac('sha256', secret).update(check).digest('hex'),
  }).toString()
}

const post = (path: string, body: object) =>
  request(stand.server()).post(`/v1/auth/social/telegram/${path}`).send(body)

const openCard = async (token: string, telegramId: string) => {
  const response = await post('mini-app', { initData: initData(token, telegramId) }).expect(200)
  const body = response.body as { isNew: boolean; accessToken: string; guest: { id: string } }
  return { isNew: body.isNew, guestId: body.guest.id, token: body.accessToken }
}

const venue = async (name: string): Promise<string> => {
  const { tenantId } = (await network(owner, 1)).venues[0]!
  await owner.tenant.update({ where: { id: tenantId }, data: { brandName: name } })
  return tenantId
}

const guestOf = async (tenantId: string) => {
  const guestId = await addGuest(owner, [tenantId])
  const chatId = newChat()
  await owner.guestIdentity.create({ data: { guestId, provider: 'TELEGRAM', externalId: chatId } })
  return { guestId, chatId }
}

/** Обновление, пришедшее этому боту. */
const to = (token: string, update: TelegramUpdate): Promise<void> => {
  const bot = app.get(TelegramBotService)
  const line = token === OLD ? { api: bot.former!, former: true } : undefined
  return app.get(TelegramUpdatesService).handle(update, Date.now(), line)
}

const write = (tenantId: string, guestId: string, text: string) =>
  app.get(DialogService).send({
    tenantId,
    guestId,
    staffId: null,
    text,
    dedupeKey: `test:${text}`,
    answers: null,
  })

const heard = async (guestId: string): Promise<string[]> =>
  (
    await owner.guestDialogMessage.findMany({
      where: { guestId, author: 'GUEST' },
      orderBy: { createdAt: 'asc' },
      select: { text: true, tenant: { select: { brandName: true } } },
    })
  ).map((row) => `${row.tenant.brandName}: ${row.text}`)

describe('Карта не меняется', () => {
  it('ТОТ ЖЕ ЧЕЛОВЕК ИЗ НОВОГО БОТА — ТА ЖЕ КАРТА, БАЛЛЫ И ЗАВЕДЕНИЯ', async () => {
    const kefir = await venue('Kefir')
    const { guestId, chatId } = await guestOf(kefir)
    const before = await owner.membership.findFirstOrThrow({ where: { guestId } })

    const old = await openCard(OLD, chatId)
    const fresh = await openCard(NEW, chatId)

    expect(old).toMatchObject({ guestId, isNew: false })
    expect(fresh).toMatchObject({ guestId, isNew: false })
    expect(await owner.membership.findMany({ where: { guestId } })).toEqual([before])
    expect(await owner.guestIdentity.count({ where: { externalId: chatId } })).toBe(1)
  })

  it('чужая подпись не проходит ни у нового бота, ни у прежнего', async () => {
    const alien = initData(`3000000003:${'x'.repeat(35)}`, newChat())
    await post('mini-app', { initData: alien }).expect(401)
    expect((await post('moved', { initData: alien }).expect(200)).body).toEqual({
      botUsername: null,
    })
  })

  it('КАРТА ЗНАЕТ, ЧТО ОТКРЫТА В ПРЕЖНЕМ БОТЕ, И ЗОВЁТ В НОВОГО', async () => {
    const who = newChat()
    const ask = async (token: string) =>
      (await post('moved', { initData: initData(token, who) }).expect(200)).body as unknown
    expect(await ask(OLD)).toEqual({ botUsername: 'new_test_bot' })
    expect(await ask(NEW)).toEqual({ botUsername: null })
  })
})

describe('Старые ссылки и QR', () => {
  const VENUE = '3f6c8a52-6b1e-4d8f-9c2a-7e5b4d3c2a10'

  it('ХВОСТ НЕ ТЕРЯЕТСЯ: ДРУГ, ТАБЛИЧКА, ПОДАРОК, ПРОБА ОПРОСА, ВХОД', async () => {
    const tails = [
      `${VENUE}_ref_7KQ2MX4P`,
      `${VENUE}_src_TBR2K7QX`,
      `${VENUE}_gift_${'a'.repeat(22)}`,
      'T'.repeat(64),
      randomBytes(24).toString('base64url'),
    ]
    for (const tail of tails) {
      const chat = newChat()
      await to(OLD, tg.says(chat, `/start ${tail}`))
      expect(tg.in(chat)).toHaveLength(1)
      expect(tg.last(chat).bot).toBe(OLD)
      expect(tg.last(chat).buttons).toEqual([
        { text: 'Перейти в нового бота', url: `https://t.me/new_test_bot?start=${tail}` },
      ])
    }
  })

  it('ПРИГЛАШЕНИЕ ДОЕЗЖАЕТ ДО КАРТЫ: СТАРЫЙ БОТ → НОВЫЙ → КНОПКА С ТЕМ ЖЕ КОДОМ', async () => {
    const chat = newChat()
    await to(OLD, tg.says(chat, `/start ${VENUE}_ref_7KQ2MX4P`))
    const tail = new URL(tg.last(chat).buttons[0]!.url!).searchParams.get('start')!
    moved.add(chat)
    await to(NEW, tg.says(chat, `/start ${tail}`))

    expect(tg.last(chat).bot).toBe(NEW)
    expect(tg.last(chat).buttons[0]?.web_app?.url).toBe(`${APP}/?venue=${VENUE}&ref=7KQ2MX4P`)
  })

  it('«Начать» без ссылки и любые слова — тоже зовёт, незнакомого не гонит в старую карту', async () => {
    for (const text of ['/start', 'Привет', undefined]) {
      const chat = newChat()
      await to(OLD, tg.says(chat, text))
      expect(tg.in(chat).map((message) => message.buttons)).toEqual([
        [{ text: 'Перейти в нового бота', url: 'https://t.me/new_test_bot' }],
      ])
    }
  })

  it('ВХОД: ССЫЛКА ВЕДЁТ В НОВОГО БОТА, И КАРТА ОТКРЫВАЕТСЯ ТА ЖЕ', async () => {
    const kefir = await venue('Kefir')
    const { guestId, chatId } = await guestOf(kefir)
    const begun = (await post('start', {}).expect(200)).body as {
      requestId: string
      claimSecret: string
      url: string
    }
    const url = new URL(begun.url)
    expect(url.pathname).toBe('/new_test_bot')

    moved.add(chatId)
    await to(NEW, tg.says(chatId, `/start ${url.searchParams.get('start')!}`))
    await to(NEW, tg.press(tg.last(chatId), 'Это я, войти'))
    const { requestId, claimSecret } = begun
    const claimed = (await post('claim', { requestId, claimSecret }).expect(200)).body as {
      state: string
      session: { guest: { id: string } }
    }
    expect(claimed.state).toBe('READY')
    expect(claimed.session.guest.id).toBe(guestId)
  })
})

describe('Сообщения', () => {
  it('НЕ НАЖАЛ «НАЧАТЬ» — ПИШЕТ СТАРЫЙ, НАЖАЛ — НОВЫЙ; КАЖДОЕ ПРИХОДИТ ОДИН РАЗ', async () => {
    const kefir = await venue('Kefir')
    const { guestId, chatId } = await guestOf(kefir)

    await write(kefir, guestId, 'первое')
    moved.add(chatId)
    await write(kefir, guestId, 'второе')

    expect(tg.in(chatId).map((message) => message.bot)).toEqual([OLD, NEW])
    expect(tg.in(chatId)[0]!.text).toContain('BonusOK → @new_test_bot')
    expect(tg.in(chatId)[1]!.text).not.toContain('@new_test_bot')
    // История одна: оба сообщения в той же переписке и оба дошли.
    const rows = await owner.guestDialogMessage.findMany({
      where: { guestId },
      orderBy: { createdAt: 'asc' },
    })
    expect(rows.map((row) => [row.text, row.delivery])).toEqual([
      ['первое', 'SENT'],
      ['второе', 'SENT'],
    ])
    expect(new Set(rows.map((row) => row.dialogId)).size).toBe(1)
  })

  it('СЛОВА СТАРОМУ БОТУ ДОХОДЯТ ДО ЗАВЕДЕНИЯ, И ГОСТЯ ЗОВУТ В НОВОГО', async () => {
    const kefir = await venue('Kefir')
    const { guestId, chatId } = await guestOf(kefir)
    await write(kefir, guestId, 'Вы забыли зонт')

    await to(OLD, tg.says(chatId, 'Зайду завтра'))

    expect(await heard(guestId)).toEqual(['Kefir: Зайду завтра'])
    expect(tg.last(chatId).buttons[0]?.url).toBe('https://t.me/new_test_bot')
    expect(tg.in(chatId).every((message) => message.bot === OLD)).toBe(true)
  })

  it('НОМЕРА СООБЩЕНИЙ ДВУХ БОТОВ СОВПАЛИ — ОТВЕТ ПОПАДАЕТ ТОМУ, КОМУ ОТВЕЧАЛИ', async () => {
    const kefir = await venue('Kefir')
    const thai = await venue('ThaiNuki')
    const { guestId, chatId } = await guestOf(kefir)
    await owner.membership.create({ data: { guestId, tenantId: thai } })

    await write(kefir, guestId, 'от Kefir старым ботом')
    moved.add(chatId)
    await write(thai, guestId, 'от ThaiNuki новым ботом')
    const [first, second] = tg.in(chatId)
    // Telegram нумерует сообщения у каждого бота с начала.
    await owner.guestDialogMessage.updateMany({
      where: { guestId, telegramMessageId: second!.id },
      data: { telegramMessageId: first!.id },
    })

    await to(NEW, tg.says(chatId, 'это для ThaiNuki', first!.id))
    await to(OLD, tg.says(chatId, 'это для Kefir', first!.id))

    expect(await heard(guestId)).toEqual(['ThaiNuki: это для ThaiNuki', 'Kefir: это для Kefir'])
  })

  it('РАССЫЛКА: КАЖДОМУ ОДНО СООБЩЕНИЕ — ЧЕРЕЗ ТОГО БОТА, ЧТО ДО НЕГО ДОСТАЁТ', async () => {
    const kefir = await venue('Kefir')
    const [here, there] = [await guestOf(kefir), await guestOf(kefir)]
    moved.add(there.chatId)
    const { id } = await owner.broadcast.create({
      data: { tenantId: kefir, title: 'Т', text: 'Скидка', audience: {}, sendAt: new Date() },
    })
    await owner.broadcastRecipient.createMany({
      data: [here, there].map(({ guestId }) => ({ tenantId: kefir, broadcastId: id, guestId })),
    })

    await app.get(BroadcastSendService).tick()
    await app.get(BroadcastSendService).tick()

    expect(tg.in(here.chatId).map((message) => message.bot)).toEqual([OLD])
    expect(tg.in(there.chatId).map((message) => message.bot)).toEqual([NEW])
    const rows = await owner.broadcastRecipient.findMany({ where: { broadcastId: id } })
    expect(rows.map((row) => row.delivery)).toEqual(['SENT', 'SENT'])
  })

  it('ОПРОС, НАЧАТЫЙ В СТАРОМ, ТАМ И ИДЁТ; В НОВОМ — СВОЙ; ОТВЕТЫ ЦЕЛЫ', async () => {
    const kefir = await venue('Kefir')
    const [here, there] = [await guestOf(kefir), await guestOf(kefir)]
    moved.add(there.chatId)
    const { id: surveyId } = await owner.survey.create({
      data: {
        tenantId: kefir,
        venuesTotal: 1,
        title: 'Опрос',
        status: 'RUNNING',
        audience: {},
        startsAt: new Date(NOON.getTime() - DAY),
        endsAt: new Date(NOON.getTime() + 30 * DAY),
        questions: {
          create: [question('Понравилось?'), question('Придёте?')].map((item, position) => ({
            ...item,
            position,
          })),
        },
        tenants: { create: { tenantId: kefir } },
      },
    })
    await owner.surveyRecipient.createMany({
      data: [here, there].map(({ guestId }) => ({ surveyId, guestId, tenantId: kefir })),
    })
    await app.get(SurveySendService).tick(NOON)

    for (const [who, token] of [
      [here, OLD],
      [there, NEW],
    ] as const) {
      expect(tg.in(who.chatId).map((message) => message.bot)).toEqual([token])
      // Гость перешёл посреди опроса — прежнее сообщение всё равно отвечает.
      moved.add(who.chatId)
      await to(token, tg.press(tg.last(who.chatId), 'Да'))
      expect(tg.last(who.chatId).text).toContain('Вопрос 2 из 2')
      await to(token, tg.press(tg.last(who.chatId), 'Нет'))
      expect(tg.in(who.chatId)).toHaveLength(1)
    }
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(4)
  })
})
