import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import type { AdminBirthdays, AdminGuestCard, AdminGuestsList } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { localDay } from '../../src/common/time/local-day'
import { PrismaService } from '../../src/core/prisma.service'

import { createMembershipFixture, createTenant } from './ledger-test-context'

/**
 * Даты рождения в бэк-офисе (25.12.2026). Анна — сегодня, Борис — через 30 дней, Вера — через 31,
 * Гриша даты не указал. У соседа — именинник сегодня: ловушка.
 */
const SECRET = 'admin-guest-birthdays-secret-not-used-anywhere'
const DAY_MS = 24 * 60 * 60 * 1000

let app: INestApplication
let owner: string
let manager: string
let cashier: string
let anna: string

const get = async <T>(path: string, token: string, status = 200): Promise<T> =>
  (
    await request(app.getHttpServer() as Server)
      .get(`/v1/admin/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(status)
  ).body as T

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  const prisma = moduleRef.get(PrismaService)
  const tenantId = await createTenant(prisma)
  const neighbour = await createTenant(prisma)
  const today = localDay('Asia/Bangkok', new Date())
  const seed = async (venue: string, name: string, inDays: number | null): Promise<string> => {
    const { guestId } = await createMembershipFixture(prisma, { tenantId: venue })
    const date = inDays === null ? null : new Date(today.getTime() + inDays * DAY_MS)
    // Високосный год рождения: «через N дней» не сбивается ни в какой день запуска.
    date?.setUTCFullYear(1992)
    await prisma.guest.update({
      where: { id: guestId },
      data: { displayName: name, birthday: date },
    })
    return guestId
  }
  anna = await seed(tenantId, 'Анна', 0)
  await seed(tenantId, 'Борис', 30)
  await seed(tenantId, 'Вера', 31)
  await seed(tenantId, 'Гриша', null)
  await seed(neighbour, 'Чужой', 0)

  const token = (role: 'OWNER' | 'MANAGER' | 'CASHIER'): string =>
    signAccessToken({ tenantId, actorId: null, role }, SECRET)
  owner = token('OWNER')
  manager = token('MANAGER')
  cashier = token('CASHIER')
})

afterAll(async () => {
  await app.close()
})

describe('дни рождения гостей', () => {
  it('БЛИЖАЙШИЕ — ПО ПОРЯДКУ, СВОИ, И ВИДНО, СКОЛЬКО ГОСТЕЙ ДАТУ НЕ УКАЗАЛИ', async () => {
    const body = await get<AdminBirthdays>('guests/birthdays?days=30', owner)

    expect(body.items.map((row) => [row.displayName, row.inDays])).toEqual([
      ['Анна', 0],
      ['Борис', 30],
    ])
    expect(body).toMatchObject({ total: 2, guests: 4, withoutBirthday: 1 })
    expect(body.items[0]?.birthday.year).toBe(1992)
  })

  it('МЕНЕДЖЕРУ — ДЕНЬ И МЕСЯЦ БЕЗ ГОДА, ТЕЛЕФОН МАСКОЙ; КАССИРУ — ОТКАЗ', async () => {
    const [first] = (await get<AdminBirthdays>('guests/birthdays', manager)).items

    expect(first?.birthday.year).toBeNull()
    expect(first?.phone ?? '•').toContain('•')
    await get('guests/birthdays', cashier, 403)
  })

  it('СПИСОК И КАРТОЧКА: ДАТА ТОЛЬКО ПО ФЛАГУ, «НЕ УКАЗАН» — ЧЕСТНЫЙ null', async () => {
    const old = await get<AdminGuestsList>('guests', owner)
    expect(old.items.every((row) => !('birthday' in row))).toBe(true)
    expect(await get(`guests/${anna}`, owner)).not.toHaveProperty('birthday')

    const rows = (await get<AdminGuestsList>('guests?detail=1', manager)).items
    expect(rows.find((row) => row.displayName === 'Гриша')?.birthday).toBeNull()
    expect(rows.find((row) => row.displayName === 'Анна')?.birthday?.year).toBeNull()
    expect((await get<AdminGuestCard>(`guests/${anna}?detail=1`, owner)).birthday).toMatchObject({
      year: 1992,
    })
  })

  it('кривое окно — 400', async () => {
    await get('guests/birthdays?days=0', owner, 400)
  })
})
