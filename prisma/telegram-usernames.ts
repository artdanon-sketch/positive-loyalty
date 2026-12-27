import { existsSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import type { TelegramApi as TelegramApiType } from '../apps/api/src/identity/telegram-api.ts'

import { loadApiRuntime } from './api-runtime.ts'

/**
 * Разовое дополнение ников Telegram нынешним гостям. docs/02, раздел 3.12.
 *
 * ЗАЧЕМ. Ник запоминается при входе и сообщении боту (`TelegramUsernameService`). Те, кто
 * вошёл до 27.12.2026, по нику не находятся, пока не откроют карту. Скрипт спрашивает Telegram
 * о каждом по числовому id (`getChat`). Гостю при этом ничего не приходит.
 *
 * ПРЕДПРОСМОТР ПО УМОЛЧАНИЮ: сколько строк без ника. Ни Telegram, ни базу не трогает.
 * Запись — только с `--write`. НИКИ, ИМЕНА И ID НЕ ПЕЧАТАЮТСЯ — только счёт.
 *
 * Повторный запуск продолжает с места остановки: спрошенные помечены `usernameAt`.
 *
 * Запуск:
 *   pnpm telegram:usernames                       — посчитать
 *   pnpm telegram:usernames --write               — спросить Telegram и записать
 *   pnpm telegram:usernames --write --limit 20    — сначала двадцать
 */

/** Десять в секунду: вдвое ниже предела Telegram, вход гостей рядом не страдает. */
const PAUSE_MS = 100
/** Подряд столько сбоев — Telegram лёг или просит подождать: останавливаемся, а не молотим. */
const FAILURES_MAX = 5

const say = (line = ''): void => void process.stdout.write(`${line}\n`)
const die = (message: string): never => {
  say(`✗ ${message}`)
  process.exit(1)
}

const args = process.argv.slice(2)
const write = args.includes('--write')
const limitAt = args.indexOf('--limit')
const limit = limitAt === -1 ? null : Number(args[limitAt + 1])
if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
  die('После --limit нужно целое число.')
}
const known = new Set(['--write', '--limit'])
const stray = args.find((arg, i) => !known.has(arg) && (limitAt === -1 || i !== limitAt + 1))
if (stray !== undefined) {
  die(`Не понимаю «${stray}». Есть только --write и --limit <сколько>.`)
}

const API_MODULE = new URL('../apps/api/dist/identity/telegram-api.js', import.meta.url)
if (!existsSync(fileURLToPath(API_MODULE))) {
  die('API не собран. Запускай через «pnpm telegram:usernames» — он собирает сам.')
}
const { TelegramApi } = (await import(API_MODULE.href)) as {
  readonly TelegramApi: new (token: string) => TelegramApiType
}

const runtime = await loadApiRuntime()
const { prisma } = runtime
const waiting = { provider: 'TELEGRAM', usernameAt: null } as const

try {
  const total = await prisma.guestIdentity.count({ where: { provider: 'TELEGRAM' } })
  const left = await prisma.guestIdentity.count({ where: waiting })
  say(`Гостей с Telegram: ${String(total)}. Ник ещё не спрашивали: ${String(left)}.`)

  if (!write) {
    say('Это предпросмотр: ничего не спрошено и не записано. Записать — с ключом --write.')
  } else {
    // Во время переезда ботов двое, и каждый видит только тех, кто с ним говорил.
    const apis = ['TELEGRAM_BOT_TOKEN_NEW', 'TELEGRAM_BOT_TOKEN']
      .map((name) => process.env[name]?.trim() ?? '')
      .filter((token) => token !== '')
      .map((token) => new TelegramApi(token))
    if (apis.length === 0) {
      die('Не задан TELEGRAM_BOT_TOKEN: спрашивать Telegram нечем.')
    }
    const rows = await prisma.guestIdentity.findMany({
      where: waiting,
      orderBy: [{ lastSeenAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      ...(limit === null ? {} : { take: limit }),
      select: { id: true, externalId: true },
    })

    const count = { found: 0, without: 0, unseen: 0, failed: 0 }
    let inRow = 0
    for (const row of rows) {
      try {
        let person: Awaited<ReturnType<TelegramApiType['getPerson']>> = null
        for (const api of apis) {
          person ??= await api.getPerson(row.externalId)
        }
        const username = person?.username?.toLowerCase() ?? null
        // Условие на usernameAt: гость мог войти, пока мы спрашивали, — его ответ свежее.
        const { count: written } = await prisma.guestIdentity.updateMany({
          where: { id: row.id, usernameAt: null },
          data: { username, usernameAt: new Date() },
        })
        if (written > 0 && username !== null) {
          await prisma.guestIdentity.updateMany({
            where: { provider: 'TELEGRAM', username, id: { not: row.id } },
            data: { username: null },
          })
        }
        count[person === null ? 'unseen' : username === null ? 'without' : 'found'] += 1
        inRow = 0
      } catch {
        count.failed += 1
        inRow += 1
        if (inRow >= FAILURES_MAX) {
          say('Telegram не отвечает несколько раз подряд — остановился. Запусти ещё раз позже.')
          break
        }
      }
      await pause(PAUSE_MS)
    }
    say(
      `Ник записан: ${String(count.found)}. Ника нет: ${String(count.without)}. ` +
        `Бот человека не видит: ${String(count.unseen)}. Сбоев: ${String(count.failed)}.`,
    )
  }
} finally {
  await runtime.close()
}
