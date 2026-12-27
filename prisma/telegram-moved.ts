import { existsSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import type { TelegramApi as TelegramApiType } from '../apps/api/src/identity/telegram-api.ts'

import { loadApiRuntime } from './api-runtime.ts'

/**
 * Сколько гостей уже перешли в нового бота — чтобы решить, пора ли выключать прежнего.
 * docs/02, раздел 1.3.4.
 *
 * ТОЛЬКО ЧИТАЕТ. Спрашивает нового бота о каждом госте по числовому id (`getChat`): кто с ним
 * не говорил, того бот не видит. Гостям ничего не приходит, в базу ничего не пишется.
 * Имена, ники и id не печатаются — только счёт.
 *
 * Запуск: pnpm telegram:moved
 */

/** Десять в секунду: вдвое ниже предела Telegram. */
const PAUSE_MS = 100
const ACTIVE_MS = 30 * 24 * 60 * 60 * 1000

const say = (line = ''): void => void process.stdout.write(`${line}\n`)
const die = (message: string): never => {
  say(`✗ ${message}`)
  process.exit(1)
}

const token = process.env['TELEGRAM_BOT_TOKEN_NEW']?.trim() ?? ''
if (token === '') {
  die('Не задан TELEGRAM_BOT_TOKEN_NEW: переезд ещё не начат.')
}

const API_MODULE = new URL('../apps/api/dist/identity/telegram-api.js', import.meta.url)
if (!existsSync(fileURLToPath(API_MODULE))) {
  die('API не собран. Запускай через «pnpm telegram:moved» — он собирает сам.')
}
const { TelegramApi } = (await import(API_MODULE.href)) as {
  readonly TelegramApi: new (token: string) => TelegramApiType
}

const runtime = await loadApiRuntime()

try {
  const api = new TelegramApi(token)
  const guests = await runtime.prisma.guestIdentity.findMany({
    where: { provider: 'TELEGRAM' },
    select: { externalId: true, lastSeenAt: true },
  })
  const count = { moved: 0, active: 0, quiet: 0, failed: 0 }

  for (const { externalId, lastSeenAt } of guests) {
    try {
      const active = lastSeenAt !== null && Date.now() - lastSeenAt.getTime() < ACTIVE_MS
      count[(await api.getPerson(externalId)) !== null ? 'moved' : active ? 'active' : 'quiet'] += 1
    } catch {
      count.failed += 1
    }
    await pause(PAUSE_MS)
  }

  say(`Гостей с Telegram: ${String(guests.length)}. Перешли в нового бота: ${String(count.moved)}.`)
  say(
    `Ещё не перешли: ${String(count.active)} заходили за последние 30 дней, ` +
      `${String(count.quiet)} — давно не заходили. Не удалось спросить: ${String(count.failed)}.`,
  )
} finally {
  await runtime.close()
}
