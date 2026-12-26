import { readFileSync } from 'node:fs'

import { parseProgramConfig, VisitPriceList } from '@positive/contracts'
import type { VisitServiceInput } from '@positive/contracts'

import { loadApiRuntime } from './api-runtime.ts'

/**
 * Включает заведению карточку посещений и загружает его прайс. docs/02, раздел 3.12.
 *
 *   pnpm setup:visit-card "<название>" <прайс.json>           — показать, что изменится
 *   pnpm setup:visit-card "<название>" <прайс.json> --write   — записать
 *
 * Заведение должно уже быть (`pnpm setup:business`). Файл прайса лежит ВНЕ репозитория: он
 * публичный, а в файле телефон заведения.
 *
 * ПОВТОРНЫЙ ЗАПУСК БЕЗОПАСЕН. Услуга находится по английским разделу и названию: цены
 * обновятся, лишнего не появится, пропавшее из файла останется как есть. Правила программы,
 * профиль и цвет ставятся только при первом включении — дальше ими владеет владелец.
 */

const say = (text: string): void => void process.stdout.write(`${text}\n`)
const die = (text: string): never => {
  say(`✗ ${text}`)
  process.exit(1)
}

const args = process.argv.slice(2).filter((arg) => arg !== '--')
const write = args.includes('--write')
const [venue, file] = args.filter((arg) => !arg.startsWith('--'))

if (venue === undefined || file === undefined) {
  die('Нужны название заведения и файл: pnpm setup:visit-card "<название>" <прайс.json>')
}

const parsed = VisitPriceList.safeParse(JSON.parse(readFileSync(file!, 'utf8')))
const list =
  parsed.data ??
  die(
    `Файл не подошёл: ${parsed.error?.issues.map((i) => `${i.path.join('.')} — ${i.message}`).join('; ') ?? ''}`,
  )
const keyOf = (row: { section: { en: string }; name: { en: string } }): string =>
  `${row.section.en}\n${row.name.en}`
if (new Set(list.services.map(keyOf)).size !== list.services.length) {
  die('В файле две услуги с одним названием в одном разделе')
}

// Под владельцем базы, как provision.ts: адрес подменяется ДО загрузки рантайма.
const ownerUrl = process.env['DATABASE_URL_OWNER']?.trim()
if (ownerUrl !== undefined && ownerUrl !== '') {
  process.env['DATABASE_URL'] = ownerUrl
}

const { prisma, close } = await loadApiRuntime()

try {
  const same = await prisma.tenant.findMany({
    where: { brandName: { equals: venue!, mode: 'insensitive' } },
    select: { id: true, brandName: true, settings: true, pointsNetworkId: true },
  })
  const tenant =
    same.length === 1 && same[0] !== undefined
      ? same[0]
      : die(same.length === 0 ? `Заведения «${venue}» нет` : `Заведений «${venue}» несколько`)
  const tenantId = tenant.id
  const card = await prisma.visitCard.findUnique({ where: { tenantId } })
  const first = card === null

  if (first && !list.card.withPoints && tenant.pointsNetworkId !== null) {
    die('Заведение в сети общих баллов: без баллов его карточка оставила бы гостя без баланса')
  }
  // Баллы у гостей уже есть — выключать их молча нельзя.
  const withPoints = await prisma.membership.count({
    where: { tenantId, pointsBalance: { not: 0 } },
  })
  if (first && !list.card.withPoints && withPoints > 0) {
    die(`У ${withPoints} гостей есть баллы: заведение без баллов скрыло бы их остаток`)
  }

  const known = new Map(
    (await prisma.visitService.findMany({ where: { tenantId } })).map((row) => [
      keyOf(row as unknown as VisitServiceInput),
      row.id,
    ]),
  )

  say(`Заведение: ${tenant.brandName}`)
  say(
    first
      ? `Карточка: включится, подарок после ${list.card.needed} отметок`
      : 'Карточка: уже есть, правила не меняю',
  )
  for (const service of list.services) {
    const prices = service.options.map((o) => `${o.key} — ${o.price / 100} ฿`).join(', ')
    say(
      `  ${known.has(keyOf(service)) ? 'обновится' : 'добавится'}  ${service.name.en}: ${prices}` +
        (service.counts ? '' : '  (в карточку не идёт)'),
    )
  }

  if (!write) {
    say('\nЭто предпросмотр, ничего не записано. Записать — та же команда с --write.')
  } else {
    await prisma.$transaction(
      async (tx) => {
        if (first) {
          await tx.visitCard.create({ data: { tenantId, ...list.card } })
          const settings = parseProgramConfig(tenant.settings)
          await tx.tenant.update({
            where: { id: tenantId },
            data: {
              settings: {
                ...settings,
                // Баллов нет — нет и обещаний о них: ни ставки, ни подарков за вступление.
                ...(list.card.withPoints
                  ? {}
                  : {
                      baseEarnRate: 0,
                      baseRedeemRate: 0,
                      tiers: [],
                      welcomeBonus: { ...settings.welcomeBonus, enabled: false },
                      referral: { ...settings.referral, enabled: false },
                      birthday: { ...settings.birthday, enabled: false },
                      staffReward: { ...settings.staffReward, enabled: false },
                    }),
                profile: {
                  about: '',
                  website: null,
                  address: '',
                  ...settings.profile,
                  phone: settings.profile?.phone ?? list.profile.phone ?? null,
                  hours: settings.profile?.hours || (list.profile.hours ?? ''),
                },
              },
            },
          })
          if (list.color !== null) {
            await tx.tenantBrand.upsert({
              where: { tenantId },
              create: { tenantId, color: list.color },
              update: {},
            })
          }
        }
        for (const [sortOrder, service] of list.services.entries()) {
          const id = known.get(keyOf(service))
          if (id === undefined) {
            await tx.visitService.create({ data: { tenantId, ...service, sortOrder } })
          } else {
            await tx.visitService.update({ where: { id }, data: { ...service, sortOrder } })
          }
        }
        await tx.auditLog.create({
          data: {
            tenantId,
            actorType: 'SYSTEM',
            action: 'VISIT_CARD_CHANGED',
            entityType: 'VisitCard',
            entityId: tenantId,
            newValue: { loaded: list.services.length, first },
          },
        })
      },
      { timeout: 60_000 },
    )
    say(`\n✓ Записано: услуг ${list.services.length}`)
  }
} finally {
  await close()
}
