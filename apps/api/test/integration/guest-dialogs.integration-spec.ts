import { randomBytes, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import {
  AdminDialogsList,
  AdminDialogThread,
  DIALOG_GUEST_BURST_MAX,
  DIALOG_TEAM_UNANSWERED_MAX,
  DIALOG_TEXT_MAX,
  GuestDialogs,
  GuestDialogThread,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { DialogBotService } from '../../src/identity/dialog-bot.service'
import { NO_PUSH_DEVICE, PushService } from '../../src/identity/push.service'
import type { TelegramApi, TelegramText, TelegramUpdate } from '../../src/identity/telegram-api'
import { TelegramApiFactory } from '../../src/identity/telegram-api.factory'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'
import { VenueBotUpdatesService } from '../../src/identity/venue-bot-updates.service'

import { createTenant } from './ledger-test-context'

/**
 * Переписка заведения с одним гостем. docs/02, разделы 2.10.1 и 5.15.1.
 *
 * API — под ролью positive_app: чужая переписка закрыта политиками базы, и под
 * владельцем таблиц тест этого не увидел бы. Telegram подменён целиком.
 */

const SECRET = 'guest-dialogs-secret-not-used-anywhere-else'
const VENUE_TOKEN = 'test-only-not-a-token'

let app: INestApplication
let ownerRef: TestingModule
let owner: PrismaService
let bot: DialogBotService
let venueBots: VenueBotUpdatesService

interface Sent {
  readonly bot: 'SHARED' | 'VENUE'
  readonly chatId: string
  readonly text: string
  readonly messageId: number
}
let sent: Sent[] = []
let nextMessageId = 1_000
/** Чаты, где бот заблокирован, и устройства с уведомлениями. */
const blocked = new Set<string>()
const devices = new Set<string>()

const outbox = (from: Sent['bot']) => (chatId: string, text: string) => {
  if (blocked.has(chatId)) {
    return Promise.reject(
      new Error('Telegram: метод sendMessage не выполнен (Forbidden: bot was blocked by the user)'),
    )
  }
  nextMessageId += 1
  sent.push({ bot: from, chatId, text, messageId: nextMessageId })
  return Promise.resolve(nextMessageId)
}
const venueApi = { sendMessage: outbox('VENUE') } as unknown as TelegramApi

const server = (): Server => app.getHttpServer() as Server
const guestAuth = (guestId: string): string => `Bearer ${signGuestToken({ guestId }, SECRET)}`

interface Venue {
  readonly id: string
  readonly name: string
  readonly owner: string
  readonly manager: string
  readonly cashier: string
  readonly managerId: string
}

const venue = async (name: string): Promise<Venue> => {
  const id = await createTenant(owner)
  await owner.tenant.update({ where: { id }, data: { brandName: name } })
  const managerId = (
    await owner.staff.create({
      data: {
        tenantId: id,
        role: 'MANAGER',
        displayName: 'Мария',
        email: `${randomUUID()}@t.test`,
      },
      select: { id: true },
    })
  ).id
  const sign = (role: string, actorId: string | null): string =>
    `Bearer ${signAccessToken({ tenantId: id, actorId, role }, SECRET)}`
  return {
    id,
    name,
    managerId,
    owner: sign('OWNER', null),
    manager: sign('MANAGER', managerId),
    cashier: sign('CASHIER', null),
  }
}

interface Person {
  readonly id: string
  readonly telegramId: string
}

/** Гость с Telegram и картой в каждом из заведений. */
const person = async (...venues: readonly Venue[]): Promise<Person> => {
  const telegramId = String(randomBytes(5).readUIntBE(0, 5))
  const { id } = await owner.guest.create({
    data: {
      displayName: 'Аня',
      locale: 'ru',
      phoneE164: `+66${String(randomBytes(4).readUInt32BE(0)).padStart(10, '1')}`,
      identities: { create: { provider: 'TELEGRAM', externalId: telegramId } },
    },
    select: { id: true },
  })
  for (const { id: tenantId } of venues) {
    await owner.membership.create({ data: { guestId: id, tenantId, source: 'ORGANIC' } })
  }
  return { id, telegramId }
}

const teamSend = (token: string, guestId: string, text: string, key: string = randomUUID()) =>
  request(server())
    .post(`/v1/admin/dialogs/${guestId}/messages`)
    .set('Authorization', token)
    .set('Idempotency-Key', key)
    .send({ text })

const teamThread = async (token: string, guestId: string): Promise<AdminDialogThread> =>
  AdminDialogThread.parse(
    (
      await request(server())
        .get(`/v1/admin/dialogs/${guestId}`)
        .set('Authorization', token)
        .expect(200)
    ).body,
  )

const inbox = async (token: string, query = ''): Promise<AdminDialogsList> =>
  AdminDialogsList.parse(
    (await request(server()).get(`/v1/admin/dialogs${query}`).set('Authorization', token)).body,
  )

const unread = async (token: string): Promise<unknown> =>
  (await request(server()).get('/v1/admin/dialogs/unread').set('Authorization', token).expect(200))
    .body

const guestSend = (guestId: string, tenantId: string, text: string, key: string = randomUUID()) =>
  request(server())
    .post(`/v1/guest/dialogs/${tenantId}/messages`)
    .set('Authorization', guestAuth(guestId))
    .send({ text, key })

const guestThread = async (guestId: string, tenantId: string): Promise<GuestDialogThread> =>
  GuestDialogThread.parse(
    (
      await request(server())
        .get(`/v1/guest/dialogs/${tenantId}`)
        .set('Authorization', guestAuth(guestId))
        .expect(200)
    ).body,
  )

const stop = (guestId: string, tenantId: string, stopped: boolean) =>
  request(server())
    .post(`/v1/guest/dialogs/${tenantId}/stop`)
    .set('Authorization', guestAuth(guestId))
    .send({ stopped })

const codeOf = (response: request.Response): string =>
  (response.body as { error: { code: string } }).error.code

let nextUpdate = 1
/** Что гость написал боту. */
const words = (who: Person, text: string | null, extra: Partial<TelegramText> = {}) => {
  nextUpdate += 1
  return {
    updateId: nextUpdate,
    messageId: nextUpdate + 500,
    userId: who.telegramId,
    chatId: who.telegramId,
    locale: 'ru',
    text,
    replyTo: null,
    sentAt: Date.now(),
    ...extra,
  } satisfies TelegramText
}

const texts = async (guestId: string, tenantId: string): Promise<string[]> =>
  (
    await owner.guestDialogMessage.findMany({
      where: { guestId, tenantId, author: 'GUEST' },
      orderBy: { createdAt: 'asc' },
      select: { text: true },
    })
  ).map((row) => row.text)

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  resetEnvCache()

  ownerRef = await Test.createTestingModule({ providers: [PrismaService] }).compile()
  await ownerRef.init()
  owner = ownerRef.get(PrismaService)

  const appRole = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appRole === undefined || appRole.trim() === '') {
    throw new Error('Не задан DATABASE_URL_TEST_APP_ROLE: без него RLS переписки не проверить')
  }
  const previous = process.env['DATABASE_URL']
  process.env['DATABASE_URL'] = appRole
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({
        enabled: true,
        api: { sendMessage: outbox('SHARED'), sendMessageWithCard: outbox('SHARED') },
      })
      .overrideProvider(TelegramApiFactory)
      .useValue({ for: () => venueApi })
      .overrideProvider(PushService)
      .useValue({
        enabled: true,
        available: true,
        publicKey: '',
        reachable: (_tx: unknown, ids: readonly string[]) =>
          Promise.resolve(ids.filter((id) => devices.has(id))),
        sendToGuest: (id: string) => Promise.resolve(devices.has(id) ? null : NO_PUSH_DEVICE),
      })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.init()
    bot = moduleRef.get(DialogBotService)
    venueBots = moduleRef.get(VenueBotUpdatesService)
  } finally {
    if (previous === undefined) {
      delete process.env['DATABASE_URL']
    } else {
      process.env['DATABASE_URL'] = previous
    }
  }
}, 60_000)

afterAll(async () => {
  await app?.close()
  await ownerRef?.close()
})

beforeEach(() => {
  sent = []
})

describe('Команда пишет гостю, гость отвечает', () => {
  it('УШЛО В TELEGRAM, ОТВЕТ БОТУ ВЕРНУЛСЯ В ТОТ ЖЕ ДИАЛОГ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)

    // До первого сообщения видно, куда оно уйдёт.
    expect(await teamThread(kefir.manager, anna.id)).toMatchObject({
      reach: { refusal: null, telegram: 'READY', push: false },
      messages: [],
    })

    const response = await teamSend(kefir.manager, anna.id, 'Анна, <b>вы</b> забыли зонт')
    expect(response.status).toBe(200)
    expect(AdminDialogThread.parse(response.body).messages).toMatchObject([
      { author: 'TEAM', staffName: 'Мария', delivery: 'SENT', channels: ['TELEGRAM'] },
    ])
    expect(sent).toHaveLength(1)
    // Разметка уходит буквами, а отправитель назван: общий бот пишет от всех.
    expect(sent[0]?.text).toContain('Kefir:\nАнна, <b>вы</b> забыли зонт')
    expect(sent[0]?.text).toContain('/stop')

    await bot.fromShared(words(anna, 'Спасибо, зайду завтра'))
    expect(sent.at(-1)?.text).toContain('Передали: Kefir')

    const thread = await teamThread(kefir.owner, anna.id)
    expect(thread.messages.map((item) => [item.author, item.text])).toEqual([
      ['TEAM', 'Анна, <b>вы</b> забыли зонт'],
      ['GUEST', 'Спасибо, зайду завтра'],
    ])
    expect(await unread(kefir.manager)).toEqual({ unread: 1 })
    expect(await inbox(kefir.manager, '?filter=waiting')).toMatchObject({
      total: 1,
      waiting: 1,
      items: [{ lastText: 'Спасибо, зайду завтра', unread: 1, stopped: false }],
    })

    await request(server())
      .post(`/v1/admin/dialogs/${anna.id}/read`)
      .set('Authorization', kefir.manager)
      .send({ upTo: thread.messages.at(-1)?.id })
      .expect(200)
    expect(await unread(kefir.manager)).toEqual({ unread: 0 })
  })

  it('ГОСТЬ ОТВЕЧАЕТ В ПРИЛОЖЕНИИ; КТО ИЗ КОМАНДЫ ПИСАЛ, ЕМУ НЕ ГОВОРЯТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.manager, anna.id, 'Как вам ужин?').expect(200)

    const list = async () =>
      GuestDialogs.parse(
        (await request(server()).get('/v1/guest/dialogs').set('Authorization', guestAuth(anna.id)))
          .body,
      )
    expect((await list()).items).toMatchObject([{ venue: 'Kefir', unread: 1 }])

    const key = randomUUID()
    await guestSend(anna.id, kefir.id, 'Очень вкусно', key).expect(200)
    await guestSend(anna.id, kefir.id, 'Очень вкусно', key).expect(200)

    expect((await list()).items).toMatchObject([{ lastText: 'Очень вкусно', unread: 0 }])
    expect(await texts(anna.id, kefir.id)).toEqual(['Очень вкусно'])
    expect(JSON.stringify(await guestThread(anna.id, kefir.id))).not.toContain('Мария')
  })

  it('ПИСЬМО В ЖУРНАЛЕ: КТО И КОМУ, НО БЕЗ ТЕКСТА', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.manager, anna.id, 'Личное').expect(200)

    const rows = await owner.auditLog.findMany({
      where: { tenantId: kefir.id, action: 'GUEST_DIALOG_SENT' },
    })
    expect(rows).toMatchObject([{ actorId: kefir.managerId, entityId: anna.id }])
    expect(JSON.stringify(rows)).not.toContain('Личное')
  })
})

describe('Повторы', () => {
  it('ВТОРОЕ НАЖАТИЕ С ТЕМ ЖЕ КЛЮЧОМ — ОДНО СООБЩЕНИЕ, ДАЖЕ ОДНОВРЕМЕННО', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const key = randomUUID()

    const both = await Promise.all([
      teamSend(kefir.manager, anna.id, 'Здравствуйте', key),
      teamSend(kefir.manager, anna.id, 'Здравствуйте', key),
    ])
    expect(both.map((response) => response.status)).toEqual([200, 200])
    await teamSend(kefir.manager, anna.id, 'Здравствуйте', key).expect(200)

    expect(sent).toHaveLength(1)
    expect((await teamThread(kefir.manager, anna.id)).messages).toHaveLength(1)

    const other = await teamSend(kefir.manager, anna.id, 'Другой текст', key)
    expect(other.status).toBe(409)
    expect(codeOf(other)).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('БЕЗ КЛЮЧА НЕ ОТПРАВЛЯЕМ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await request(server())
      .post(`/v1/admin/dialogs/${anna.id}/messages`)
      .set('Authorization', kefir.manager)
      .send({ text: 'Привет' })
      .expect(400)
    expect(sent).toHaveLength(0)
  })

  it('TELEGRAM ПРИСЛАЛ ТО ЖЕ ОБНОВЛЕНИЕ ЕЩЁ РАЗ — ВТОРОГО СООБЩЕНИЯ НЕТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.manager, anna.id, 'Здравствуйте').expect(200)

    const update = words(anna, 'Привет')
    await bot.fromShared(update)
    const after = sent.length
    await bot.fromShared(update)

    expect(await texts(anna.id, kefir.id)).toEqual(['Привет'])
    expect(sent).toHaveLength(after)
  })
})

describe('Кому нельзя', () => {
  it('КАССИР НЕ ПИШЕТ И НЕ ЧИТАЕТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)

    await teamSend(kefir.cashier, anna.id, 'Привет').expect(403)
    for (const path of ['', '/unread', `/${anna.id}`]) {
      await request(server())
        .get(`/v1/admin/dialogs${path}`)
        .set('Authorization', kefir.cashier)
        .expect(403)
    }
    expect(sent).toHaveLength(0)
  })

  it('ДРУГОЕ ЗАВЕДЕНИЕ НЕ ВИДИТ ПЕРЕПИСКУ, ДАЖЕ ЕСЛИ ГОСТЬ ОБЩИЙ', async () => {
    const kefir = await venue('Kefir')
    const thai = await venue('ThaiNuki')
    const alien = await venue('Чужие')
    const anna = await person(kefir, thai)
    await teamSend(kefir.owner, anna.id, 'Только для Kefir').expect(200)

    expect((await teamThread(thai.owner, anna.id)).messages).toEqual([])
    expect((await inbox(thai.owner)).items).toEqual([])

    // Не свой гость — 404: не видно даже, что он есть.
    await request(server())
      .get(`/v1/admin/dialogs/${anna.id}`)
      .set('Authorization', alien.owner)
      .expect(404)
    await teamSend(alien.owner, anna.id, 'Привет').expect(404)

    // Гость чужому заведению тоже не напишет.
    await guestSend(anna.id, alien.id, 'Привет').expect(404)
    expect(sent).toHaveLength(1)
  })

  it('ПОД РОЛЬЮ ПРИЛОЖЕНИЯ БЕЗ КОНТУРА ПЕРЕПИСОК НЕТ, ГОСТЬ ИХ НЕ МЕНЯЕТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const boris = await person(kefir)
    await teamSend(kefir.owner, anna.id, 'Привет').expect(200)

    const prisma = app.get(PrismaService)
    const where = { guestId: anna.id }
    expect(await prisma.guestDialog.count({ where })).toBe(0)
    expect(await prisma.guestDialogMessage.count({ where })).toBe(0)
    expect(await prisma.forGuest(boris.id, (tx) => tx.guestDialogMessage.count({ where }))).toBe(0)
    expect(
      await prisma.forGuest(anna.id, (tx) =>
        tx.guestDialogMessage.updateMany({ where, data: { text: 'Подменил' } }),
      ),
    ).toEqual({ count: 0 })
  })

  it('МЕНЕДЖЕРУ ТЕЛЕФОН МАСКИРОВАН, ВЛАДЕЛЬЦУ ЦЕЛИКОМ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    expect((await teamThread(kefir.manager, anna.id)).guest.phone).toContain('•')
    expect((await teamThread(kefir.owner, anna.id)).guest.phone).not.toContain('•')
  })
})

describe('Отказ гостя', () => {
  it('ОСТАНОВИЛ В ПРИЛОЖЕНИИ — СЕРВЕР НЕ ОТПРАВЛЯЕТ; НАПИСАЛ САМ — СНОВА МОЖНО', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.owner, anna.id, 'Привет').expect(200)
    await stop(anna.id, kefir.id, true).expect(200)

    expect((await teamThread(kefir.owner, anna.id)).reach.refusal).toBe('STOPPED')
    const refused = await teamSend(kefir.owner, anna.id, 'Ещё раз')
    expect(refused.status).toBe(409)
    expect(codeOf(refused)).toBe('DIALOG_STOPPED')
    expect(sent).toHaveLength(1)
    expect((await guestThread(anna.id, kefir.id)).stopped).toBe(true)

    await guestSend(anna.id, kefir.id, 'Подскажите часы работы').expect(200)
    await teamSend(kefir.owner, anna.id, 'С десяти').expect(200)
  })

  it('/stop БОТУ ОСТАНАВЛИВАЕТ ВСЕ ПЕРЕПИСКИ ЭТОГО БОТА', async () => {
    const kefir = await venue('Kefir')
    const thai = await venue('ThaiNuki')
    const anna = await person(kefir, thai)
    await teamSend(kefir.owner, anna.id, 'Привет').expect(200)
    await teamSend(thai.owner, anna.id, 'Привет').expect(200)

    await bot.fromShared(words(anna, '/stop'))
    expect(sent.at(-1)?.text).toContain('Переписка остановлена')

    await teamSend(kefir.owner, anna.id, 'Ещё').expect(409)
    await teamSend(thai.owner, anna.id, 'Ещё').expect(409)
  })

  it('ЗАБЛОКИРОВАЛ БОТА — «НЕ ДОСТАВЛЕНО», И ДАЛЬШЕ ЭТО ВИДНО ЗАРАНЕЕ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    blocked.add(anna.telegramId)

    const response = await teamSend(kefir.owner, anna.id, 'Привет')
    expect(AdminDialogThread.parse(response.body)).toMatchObject({
      reach: { refusal: null, telegram: 'BLOCKED', push: false },
      messages: [{ delivery: 'FAILED', failure: 'BOT_BLOCKED', channels: [] }],
    })

    // Есть уведомления приложения — дошло туда, а про бота сказано всё равно.
    devices.add(anna.id)
    const viaApp = await teamSend(kefir.owner, anna.id, 'Второе')
    expect(AdminDialogThread.parse(viaApp.body).messages.at(-1)).toMatchObject({
      delivery: 'SENT',
      channels: ['PUSH'],
      failure: 'BOT_BLOCKED',
    })
  })

  it('КАРТУ ЗАВЁЛ КАССИР, В ПРИЛОЖЕНИЕ НЕ ВХОДИЛ — ПИСАТЬ НЕКУДА', async () => {
    const kefir = await venue('Kefir')
    const { id } = await owner.guest.create({ data: { locale: 'ru' }, select: { id: true } })
    await owner.membership.create({ data: { guestId: id, tenantId: kefir.id, source: 'ORGANIC' } })

    const refused = await teamSend(kefir.owner, id, 'Привет')
    expect(refused.status).toBe(409)
    expect(codeOf(refused)).toBe('DIALOG_NO_APP')
    expect(await owner.guestDialog.count({ where: { guestId: id } })).toBe(0)
  })
})

describe('Пределы', () => {
  it('ПЯТЬ ПОДРЯД БЕЗ ОТВЕТА — СТОП; ОТВЕТИЛ — СНОВА МОЖНО', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    for (let n = 0; n < DIALOG_TEAM_UNANSWERED_MAX; n += 1) {
      await teamSend(kefir.owner, anna.id, `Вопрос ${String(n)}`).expect(200)
    }
    const refused = await teamSend(kefir.owner, anna.id, 'Шестой')
    expect(refused.status).toBe(429)
    expect(codeOf(refused)).toBe('DIALOG_UNANSWERED_LIMIT')

    await guestSend(anna.id, kefir.id, 'Я тут').expect(200)
    await teamSend(kefir.owner, anna.id, 'Отлично').expect(200)
  })

  it('ГОСТЬ — НЕ БОЛЬШЕ ДЕСЯТИ ЗА ДЕСЯТЬ МИНУТ, И БОТ ОБ ЭТОМ ГОВОРИТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    for (let n = 0; n < DIALOG_GUEST_BURST_MAX; n += 1) {
      await guestSend(anna.id, kefir.id, `Сообщение ${String(n)}`).expect(200)
    }
    await guestSend(anna.id, kefir.id, 'Лишнее').expect(429)
    await bot.fromShared(words(anna, 'Лишнее'))
    expect(sent.at(-1)?.text).toContain('Слишком много')
    expect(await texts(anna.id, kefir.id)).toHaveLength(DIALOG_GUEST_BURST_MAX)
  })

  it('ПУСТОЕ И СЛИШКОМ ДЛИННОЕ — 400', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.owner, anna.id, '   ').expect(400)
    await teamSend(kefir.owner, anna.id, 'я'.repeat(DIALOG_TEXT_MAX + 1)).expect(400)
    await guestSend(anna.id, kefir.id, 'я'.repeat(DIALOG_TEXT_MAX + 1)).expect(400)
  })

  it('ИСТОРИЯ — СТРАНИЦАМИ, СТАРЫЕ ПО ЗАПРОСУ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await teamSend(kefir.owner, anna.id, 'Первое').expect(200)
    const dialog = await owner.guestDialog.findFirstOrThrow({ where: { guestId: anna.id } })
    await owner.guestDialogMessage.createMany({
      data: Array.from({ length: 40 }, (_, n) => ({
        dialogId: dialog.id,
        tenantId: kefir.id,
        guestId: anna.id,
        author: 'GUEST',
        text: `№${String(n)}`,
        dedupeKey: `seed:${String(n)}`,
        createdAt: new Date(Date.now() + 1_000 + n),
      })),
    })

    const last = await guestThread(anna.id, kefir.id)
    expect(last.hasMore).toBe(true)
    expect(last.messages.at(-1)?.text).toBe('№39')
    const older = GuestDialogThread.parse(
      (
        await request(server())
          .get(`/v1/guest/dialogs/${kefir.id}?before=${last.messages[0]?.id ?? ''}`)
          .set('Authorization', guestAuth(anna.id))
      ).body,
    )
    expect(older.hasMore).toBe(false)
    expect(older.messages[0]?.text).toBe('Первое')
    expect(older.messages).toHaveLength(11)
  })
})

describe('Общий бот: кому отдать ответ', () => {
  it('ПИСАЛИ ДВОЕ — НЕ УГАДЫВАЕТ, ПРОСИТ «ОТВЕТИТЬ»; ЖЕСТ РЕШАЕТ', async () => {
    const kefir = await venue('Kefir')
    const thai = await venue('ThaiNuki')
    const anna = await person(kefir, thai)
    await teamSend(kefir.owner, anna.id, 'От Kefir').expect(200)
    const kefirMessage = sent.at(-1)?.messageId ?? 0
    await teamSend(thai.owner, anna.id, 'От ThaiNuki').expect(200)

    await bot.fromShared(words(anna, 'Да'))
    expect(sent.at(-1)?.text).toContain('выберите «Ответить»')
    expect(await texts(anna.id, kefir.id)).toEqual([])
    expect(await texts(anna.id, thai.id)).toEqual([])

    await bot.fromShared(words(anna, 'Да', { replyTo: kefirMessage }))
    expect(await texts(anna.id, kefir.id)).toEqual(['Да'])
    expect(await texts(anna.id, thai.id)).toEqual([])
  })

  it('НИКТО НЕ ПИСАЛ, НЕЗНАКОМЕЦ, ФОТО — ЧЕСТНЫЙ ОТВЕТ, А НЕ ТИШИНА', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)

    await bot.fromShared(words(anna, 'Алло'))
    expect(sent.at(-1)?.text).toContain('откройте карту')
    await bot.fromShared(words({ id: '', telegramId: '99' }, 'Кто вы'))
    expect(sent.at(-1)?.text).toContain('откройте карту')

    await teamSend(kefir.owner, anna.id, 'Привет').expect(200)
    await bot.fromShared(words(anna, null))
    expect(sent.at(-1)?.text).toContain('только текст')
  })
})

describe('Бот заведения', () => {
  it('ПИШЕТ СВОИМ БОТОМ, ОТВЕТ ПРИХОДИТ СЮДА ЖЕ; БЛОКИРОВКУ ОБЩИМ НЕ ОБХОДИТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const chatId = `7${anna.telegramId}`
    await owner.venueBot.create({
      data: { tenantId: kefir.id, token: VENUE_TOKEN, username: `bot_${randomUUID().slice(0, 8)}` },
    })
    await owner.venueBotChat.create({ data: { tenantId: kefir.id, guestId: anna.id, chatId } })

    await teamSend(kefir.owner, anna.id, 'Привет').expect(200)
    expect(sent).toMatchObject([{ bot: 'VENUE', chatId }])
    expect(sent[0]?.text.startsWith('Привет')).toBe(true)

    const update: TelegramUpdate = {
      update_id: 9_001,
      message: {
        message_id: 77,
        from: { id: Number(chatId), is_bot: false },
        chat: { id: Number(chatId), type: 'private' },
        text: 'Здравствуйте',
        date: Math.floor(Date.now() / 1_000),
      },
    }
    await venueBots.handle(kefir.id, venueApi, update)
    await venueBots.handle(kefir.id, venueApi, update)
    expect(await texts(anna.id, kefir.id)).toEqual(['Здравствуйте'])

    blocked.add(chatId)
    sent = []
    const refused = await teamSend(kefir.owner, anna.id, 'Вы тут?')
    expect(AdminDialogThread.parse(refused.body)).toMatchObject({
      reach: { telegram: 'BLOCKED' },
      messages: [{}, {}, { delivery: 'FAILED', failure: 'BOT_BLOCKED' }],
    })
    expect(sent).toHaveLength(0)
  })
})

describe('Один чат бота у двух карт', () => {
  const connected = async () => {
    const kefir = await venue('Kefir')
    const first = await person(kefir)
    const second = await person(kefir)
    const chatId = `8${first.telegramId}`
    await owner.venueBot.create({
      data: { tenantId: kefir.id, token: VENUE_TOKEN, username: `bot_${randomUUID().slice(0, 8)}` },
    })
    await owner.venueBotChat.create({
      data: { tenantId: kefir.id, guestId: first.id, chatId, startedAt: new Date(1_000) },
    })
    await owner.venueBotChat.create({ data: { tenantId: kefir.id, guestId: second.id, chatId } })
    const say = (text: string) => bot.fromVenue(kefir.id, venueApi, words(first, text, { chatId }))
    return { kefir, first, second, say }
  }

  it('ОТВЕТ — В ТУ ПЕРЕПИСКУ, ГДЕ ПИСАЛИ, А НЕ НА КАРТУ, ПОДКЛЮЧЁННУЮ ПОЗЖЕ', async () => {
    const { kefir, first, second, say } = await connected()
    await teamSend(kefir.owner, first.id, 'Вы забыли зонт').expect(200)
    await say('Зайду завтра')

    expect(await texts(first.id, kefir.id)).toEqual(['Зайду завтра'])
    expect(await texts(second.id, kefir.id)).toEqual([])
  })

  it('КАРТУ ВЛИЛИ В ДРУГУЮ — ОТВЕТ У ДЕЙСТВУЮЩЕЙ', async () => {
    const { kefir, first, second, say } = await connected()
    const into = await owner.membership.findFirstOrThrow({
      where: { tenantId: kefir.id, guestId: first.id },
      select: { id: true },
    })
    await owner.membership.updateMany({
      where: { tenantId: kefir.id, guestId: second.id },
      data: { mergedIntoId: into.id },
    })
    await say('Я тут')

    expect(await texts(first.id, kefir.id)).toEqual(['Я тут'])
  })
})

describe('Жалобы и предложения — внутри переписки', () => {
  const complain = (guestId: string, tenantId: string, text: string) =>
    request(server())
      .post('/v1/guest/messages')
      .set('Authorization', guestAuth(guestId))
      .send({ tenantId, kind: 'COMPLAINT', text })

  it('ОБРАЩЕНИЕ СРАЗУ В ДИАЛОГЕ С ПОМЕТКОЙ, ОТВЕТ ВИДЯТ И ПРЕЖНИЕ ПРИЛОЖЕНИЯ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    await complain(anna.id, kefir.id, 'Долго несли').expect(201)

    expect(await unread(kefir.owner)).toEqual({ unread: 1 })
    expect((await inbox(kefir.owner, '?filter=complaints')).items).toMatchObject([
      { lastText: 'Долго несли', lastKind: 'COMPLAINT' },
    ])
    expect((await inbox(kefir.owner, '?filter=suggestions')).total).toBe(0)

    await teamSend(kefir.owner, anna.id, 'Извините, разберёмся').expect(200)
    const old = await request(server())
      .get('/v1/guest/messages')
      .set('Authorization', guestAuth(anna.id))
    expect(old.body).toMatchObject({ items: [{ reply: 'Извините, разберёмся' }] })
  })

  it('ПРЕЖНИЙ ЭКРАН ВЛАДЕЛЬЦА ОТВЕЧАЕТ ЧЕРЕЗ ПЕРЕПИСКУ, ПОВТОР НЕ ЗАДВАИВАЕТ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const { id } = (await complain(anna.id, kefir.id, 'Холодно')).body as { id: string }
    const reply = () =>
      request(server())
        .post(`/v1/admin/messages/${id}/reply`)
        .set('Authorization', kefir.owner)
        .send({ text: 'Включили отопление' })

    await reply().expect(200)
    await reply().expect(200)
    expect(sent).toHaveLength(1)
    expect((await teamThread(kefir.owner, anna.id)).messages).toHaveLength(2)
  })

  it('ОТВЕТИЛИ НА ОБРАЩЕНИЕ, КОТОРОГО В ПЕРЕПИСКЕ ЕЩЁ НЕТ, — ОТВЕТ ОДИН', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const { id } = await owner.guestMessage.create({
      data: { tenantId: kefir.id, guestId: anna.id, kind: 'COMPLAINT', text: 'Холодно' },
      select: { id: true },
    })
    expect(await unread(kefir.owner)).toEqual({ unread: 1 })

    await owner.guestMessage.create({
      data: { tenantId: kefir.id, guestId: anna.id, kind: 'COMPLAINT', text: 'И шумно' },
    })
    await request(server())
      .post(`/v1/admin/messages/${id}/reply`)
      .set('Authorization', kefir.owner)
      .send({ text: 'Включили отопление' })
      .expect(200)
    await inbox(kefir.owner)

    expect(
      (await teamThread(kefir.owner, anna.id)).messages.map((message) => message.text),
    ).toEqual(['Холодно', 'И шумно', 'Включили отопление'])
  })

  it('НАКОПЛЕННОЕ ДО ОБНОВЛЕНИЯ ПЕРЕНОСИТСЯ С ОТВЕТАМИ И ОДИН РАЗ', async () => {
    const kefir = await venue('Kefir')
    const anna = await person(kefir)
    const day = 24 * 60 * 60 * 1_000
    const at = (daysAgo: number): Date => new Date(Date.now() - daysAgo * day)
    const base = { tenantId: kefir.id, guestId: anna.id }
    await owner.guestMessage.createMany({
      data: [
        {
          ...base,
          kind: 'COMPLAINT',
          text: 'Старая жалоба',
          createdAt: at(9),
          reply: 'Исправили',
          repliedAt: at(8),
          repliedBy: kefir.managerId,
        },
        { ...base, kind: 'SUGGESTION', text: 'Идея без ответа', createdAt: at(2) },
      ],
    })

    await inbox(kefir.owner)
    const list = await inbox(kefir.owner)
    expect(list).toMatchObject({
      total: 1,
      waiting: 1,
      items: [{ unread: 1, lastKind: 'SUGGESTION' }],
    })
    expect(
      (await teamThread(kefir.owner, anna.id)).messages.map((item) => [
        item.text,
        item.kind,
        item.staffName,
      ]),
    ).toEqual([
      ['Старая жалоба', 'COMPLAINT', null],
      ['Исправили', null, 'Мария'],
      ['Идея без ответа', 'SUGGESTION', null],
    ])
  })
})
