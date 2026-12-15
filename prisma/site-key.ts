import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import type { AuditService as AuditServiceType } from '../apps/api/src/core/audit.service.ts'
import type { PrismaService } from '../apps/api/src/core/prisma.service.ts'

import { loadApiRuntime } from './api-runtime.ts'

/**
 * Выдаёт ключ сайта заведения для «Заказать» из приложения. docs/02, раздел 5.6.11.
 *
 * Сайт этим ключом меняет одноразовый билет из адреса (`#lt=…`) на имя и телефон
 * гостя. Один ключ на сайт; в нём — заведения, которые сайт обслуживает.
 *
 * КЛЮЧ ПОКАЗЫВАЕТСЯ ОДИН РАЗ. В базе — только его хеш; потерянный ключ не
 * восстановить, только выдать новый тем же запуском. Повторная выдача для того же
 * сайта ЗАМЕНЯЕТ ключ: старый перестаёт работать сразу.
 *
 * ПОД ВЛАДЕЛЬЦЕМ БАЗЫ, как `setup:business`: таблица ключей роли приложения
 * закрыта целиком. Каждая выдача — строка SITE_KEY_ISSUED в журнале аудита.
 *
 * Запуск:
 *   pnpm site:key thainuki.asia Kefir ThaiNuki     — выдать (или заменить) ключ
 *   pnpm site:key --revoke thainuki.asia           — отозвать: сайт перестаёт узнавать гостей
 *   pnpm site:key thainuki.asia Kefir --out site.env — ключ не на экран, а в файл
 *                                                     `LOYALTY_SITE_KEY=…` (для `supabase secrets set --env-file`)
 *
 * Заведения — по названию (без учёта регистра) или по id.
 */

const out = process.stdout
const say = (s = ''): void => void out.write(`${s}\n`)

const die = (message: string): never => {
  say('')
  say(`✗ ${message}`)
  say('')
  process.exit(1)
}

const argv = process.argv.slice(2).map((arg) => arg.trim())
const outAt = argv.indexOf('--out')
const outFile = outAt === -1 ? undefined : argv[outAt + 1]
const args = outAt === -1 ? argv : argv.filter((_, i) => i !== outAt && i !== outAt + 1)
const revoke = args[0] === '--revoke'
const [siteArg, ...venues] = revoke ? args.slice(1) : args

const USAGE =
  'Пример:  pnpm site:key thainuki.asia Kefir ThaiNuki\n' +
  '         pnpm site:key --revoke thainuki.asia\n' +
  '         pnpm site:key thainuki.asia Kefir --out site.env   (ключ — в файл, не на экран)\n' +
  '  Сначала имя сайта, потом заведения.'

const site = siteArg !== undefined && siteArg.length > 0 ? siteArg : die(USAGE)

if (revoke ? venues.length > 0 : venues.length === 0) {
  die(USAGE)
}

if (
  outAt !== -1 &&
  (revoke || outFile === undefined || outFile === '' || outFile.startsWith('--'))
) {
  die(USAGE)
}

// Под владельцем базы, как setup:business: роли приложения таблица SiteKey закрыта
// целиком (REVOKE ALL). Подменяется ДО загрузки рантайма — PrismaService читает адрес при создании пула.
const ownerUrl = process.env['DATABASE_URL_OWNER']?.trim()
if (ownerUrl !== undefined && ownerUrl !== '') {
  process.env['DATABASE_URL'] = ownerUrl
}

const DIST = new URL('../apps/api/dist/', import.meta.url)
const SITE_KEY_MODULE = new URL('integrations/site-key.js', DIST)
const HASH_MODULE = new URL('common/crypto/hash-secret.js', DIST)
const AUDIT_MODULE = new URL('core/audit.service.js', DIST)

if (![SITE_KEY_MODULE, HASH_MODULE, AUDIT_MODULE].every((m) => existsSync(fileURLToPath(m)))) {
  die('API не собран. Запускай через «pnpm site:key …» — он собирает сам.')
}

/** Те же функции, что у API: второй реализации ключа и хеша быть не должно. */
const { newSiteKey } = (await import(SITE_KEY_MODULE.href)) as { readonly newSiteKey: () => string }
const { hashSecret } = (await import(HASH_MODULE.href)) as {
  readonly hashSecret: (secret: string) => string
}
const { AuditService } = (await import(AUDIT_MODULE.href)) as {
  readonly AuditService: new (prisma: PrismaService) => AuditServiceType
}

const runtime = await loadApiRuntime()
const { prisma } = runtime

/** Ключ сайта отозван: обмен билетов этим ключом — сразу 401. Строка остаётся для аудита. */
const revokeKey = async (): Promise<void> => {
  const done = await prisma.$transaction(async (tx) => {
    const row = await tx.siteKey.findUnique({ where: { name: site }, select: { id: true } })
    if (row === null) {
      return false
    }
    await tx.siteKey.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
    await new AuditService(tx as unknown as PrismaService).writeOrThrow({
      action: 'SITE_KEY_REVOKED',
      actorType: 'SYSTEM',
      entityType: 'SiteKey',
      entityId: row.id,
      newValue: { site },
    })
    return true
  })

  say('')
  say(
    done
      ? `Ключ сайта ${site} отозван. Новый — тем же скриптом без --revoke.`
      : `✗ Ключа сайта ${site} нет.`,
  )
  say('')
}

try {
  if (revoke) {
    await revokeKey()
  } else {
    const found: Array<{ id: string; brandName: string }> = []

    for (const venue of venues) {
      const matches = await prisma.tenant.findMany({
        where: {
          OR: [{ id: venue }, { brandName: { equals: venue, mode: 'insensitive' } }],
        },
        select: { id: true, brandName: true },
      })

      if (matches.length !== 1) {
        die(
          matches.length === 0
            ? `Заведение «${venue}» не найдено. Ничего не изменено.`
            : `Заведений «${venue}» несколько — укажи id. Ничего не изменено.`,
        )
      }

      const match = matches[0]
      if (match !== undefined && !found.some((f) => f.id === match.id)) {
        found.push(match)
      }
    }

    const key = newSiteKey()
    const keyHash = hashSecret(key)
    const tenantIds = found.map((f) => f.id)

    // Ключ и след в аудите — одной транзакцией: выданный без следа ключ недопустим.
    await prisma.$transaction(async (tx) => {
      const row = await tx.siteKey.upsert({
        where: { name: site },
        update: { keyHash, tenantIds, revokedAt: null },
        create: { id: randomUUID(), name: site, keyHash, tenantIds },
        select: { id: true },
      })

      // AuditService пишет сырым INSERT — транзакционному клиенту этого хватает.
      await new AuditService(tx as unknown as PrismaService).writeOrThrow({
        action: 'SITE_KEY_ISSUED',
        actorType: 'SYSTEM',
        entityType: 'SiteKey',
        entityId: row.id,
        newValue: { site, tenantIds },
      })
    })

    say('')
    say(`Ключ сайта ${site} для: ${found.map((f) => f.brandName).join(', ')}`)
    say('')
    if (outFile === undefined) {
      say(`  ${key}`)
      say('')
      say('  Показывается ОДИН раз. Положи его в секрет сайта (LOYALTY_SITE_KEY) и закрой окно.')
    } else {
      writeFileSync(outFile, `LOYALTY_SITE_KEY=${key}\n`, { mode: 0o600 })
      say(`  Записан в ${outFile} (на экран не выводится). Отдай файл в секреты сайта и удали его.`)
    }
    say('  Прежний ключ этого сайта, если был, больше не работает.')
    say('')
  }
} finally {
  await runtime.close()
}
