import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { VenueFriends, VenuePage } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'

import {
  createMembershipFixture,
  createTenant,
  idempotencyKey,
  type MembershipFixture,
  POS_ORIGIN,
} from './ledger-test-context'

/** Страница заведения и «Друзья» глазами гостя. docs/02, разделы 2.5 и 2.16. */

const SECRET = 'venue-page-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let tenantId: string
let me: MembershipFixture
let friend: MembershipFixture
let second: MembershipFixture
let stranger: MembershipFixture

const get = (path: string, guestId = me.guestId, venue = tenantId) =>
  request(app.getHttpServer() as Server)
    .get(`/v1/guest/venues/${venue}/${path}`)
    .set('Authorization', `Bearer ${signGuestToken({ guestId }, SECRET)}`)

const setSettings = async (settings: object): Promise<void> => {
  await prisma.forTenant(tenantId, (tx) =>
    tx.tenant.update({ where: { id: tenantId }, data: { settings } }),
  )
}

const grant = async (membershipId: string, key: string, amount: number): Promise<void> => {
  await ledger.grant(
    {
      membershipId,
      amount,
      idempotencyKey: key,
      refType: 'referral',
      refId: membershipId,
      ...POS_ORIGIN,
    },
    { tenantId },
  )
}

const SETTINGS = {
  mode: 'CASHBACK',
  baseEarnRate: 3,
  baseRedeemRate: 30,
  welcomeBonus: { enabled: true, amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
  referral: { enabled: true, reward: 8_500, levels: [5, 0, 1] },
  tiers: [
    { id: 'new', name: 'Новичок', earnRate: 3, redeemRate: 30, conditions: [] },
    {
      id: 'own',
      name: 'Свой',
      earnRate: 5,
      redeemRate: 50,
      conditions: [{ type: 'VISITS_TOTAL', gt: 4 }],
    },
    { id: 'vip', name: 'Для друзей', earnRate: 20, redeemRate: 100, hidden: true, conditions: [] },
    {
      id: 'gold',
      name: 'Золото',
      earnRate: 7,
      redeemRate: 70,
      conditions: [
        { type: 'SPENT_TOTAL', gt: 999_999 },
        { type: 'VISITS_TOTAL', gt: 9 },
      ],
    },
  ],
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)
  ledger = moduleRef.get(LedgerService)

  tenantId = await createTenant(prisma)
  await setSettings(SETTINGS)
  me = await createMembershipFixture(prisma, { tenantId })
  friend = await createMembershipFixture(prisma, { tenantId })
  second = await createMembershipFixture(prisma, { tenantId })
  stranger = await createMembershipFixture(prisma)

  await prisma.forTenant(tenantId, async (tx) => {
    await tx.membership.update({
      where: { id: me.membershipId },
      data: { visitsTotal: 7, spentTotal: 200_000 },
    })
    await tx.membership.update({
      where: { id: friend.membershipId },
      data: { referredById: me.membershipId },
    })
    await tx.membership.update({
      where: { id: second.membershipId },
      data: { referredById: friend.membershipId },
    })
  })
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Страница заведения', () => {
  it('СТАТУС И СТАВКИ — КАК У КАССЫ; ЛЕСТНИЦА БЕЗ СКРЫТОГО СТАТУСА', async () => {
    const page = VenuePage.parse((await get('page').expect(200)).body)

    expect(page).toMatchObject({ mode: 'CASHBACK', earnRate: 5, redeemRate: 50 })
    expect(page.tiers.map((tier) => [tier.name, tier.state])).toEqual([
      ['Новичок', 'DONE'],
      ['Свой', 'CURRENT'],
      ['Золото', 'NEXT'],
    ])
    expect(page.tiers[2]).toMatchObject({ spentOver: 999_999, visitsOver: 9, friendsOver: null })
    // Семь визитов из десяти ближе, чем 2 000 из 10 000 ฿.
    expect(page.progress).toBeCloseTo(0.7)
  })

  it('НЕТ ОТЗЫВОВ — РЕЙТИНГА НЕТ, А НЕ НОЛЬ', async () => {
    const page = VenuePage.parse((await get('page')).body)
    expect(page.rating).toBeNull()
  })

  it('КОНТРОЛЬНАЯ ГРУППА: КАССА НЕ НАЧИСЛЯЕТ — И ПРОЦЕНТА НЕ ОБЕЩАЕМ', async () => {
    const control = await createMembershipFixture(prisma, { tenantId })
    await prisma.forTenant(tenantId, (tx) =>
      tx.membership.update({ where: { id: control.membershipId }, data: { isControlGroup: true } }),
    )

    const page = VenuePage.parse((await get('page', control.guestId)).body)
    expect(page).toMatchObject({ earnRate: 0, redeemRate: 30, tiers: [] })
  })

  it('чужое заведение и без токена — отказ', async () => {
    await get('page', stranger.guestId).expect(404)
    await get('friends', stranger.guestId).expect(404)
    await request(app.getHttpServer() as Server)
      .get(`/v1/guest/venues/${tenantId}/page`)
      .expect(401)
  })
})

describe('Друзья', () => {
  it('КАЖДЫЙ КРУГ СО СВОЕЙ СУММОЙ; КРУГ БЕЗ ПРОЦЕНТА НЕ ПОКАЗЫВАЕМ', async () => {
    const receipt = idempotencyKey('чек:с:двоеточием')
    await grant(me.membershipId, `referral:${friend.membershipId}`, 8_500)
    await grant(me.membershipId, `referral-share:${friend.membershipId}:${receipt}:1`, 1_200)
    await grant(me.membershipId, `referral-share:${second.membershipId}:${receipt}:3`, 300)

    const friends = VenueFriends.parse((await get('friends').expect(200)).body)

    expect(friends).toMatchObject({
      mode: 'POINTS',
      reward: 8_500,
      rewardLimit: 10,
      invited: 1,
      came: 0,
      welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
      rewards: 8_500,
      earned: 10_000,
    })
    expect(friends.circles).toEqual([
      { level: 1, pct: 5, friends: 1, earned: 1_200 },
      { level: 3, pct: 1, friends: 0, earned: 300 },
    ])
  })

  it('НИ ТЕЛЕФОНОВ, НИ ИМЁН ЧУЖОГО КРУГА: ПОИМЁННО — ТОЛЬКО СВОИ ПРИГЛАШЁННЫЕ', async () => {
    const name = async (guestId: string, displayName: string): Promise<void> => {
      await prisma.guest.update({ where: { id: guestId }, data: { displayName } })
    }
    await name(friend.guestId, 'Анна Котова')
    await name(second.guestId, 'Борис Чужой')

    const answers = JSON.stringify([
      (await get('friends').expect(200)).body,
      (await get('referral/earnings').expect(200)).body,
      (await get('referral').expect(200)).body,
    ])
    expect(answers).toContain('Анна К.')
    for (const hidden of [
      'Котова',
      'Борис',
      friend.guestPhone.replace('+', ''),
      second.guestPhone.replace('+', ''),
      friend.guestId,
      second.guestId,
      second.membershipId,
    ]) {
      expect(answers).not.toContain(hidden)
    }

    // Касса записала вместо имени номер — друг его тоже не увидит.
    await name(friend.guestId, friend.guestPhone)
    const unnamed = JSON.stringify((await get('referral/earnings')).body)
    expect(unnamed).not.toContain(friend.guestPhone.replace('+', ''))
    expect(unnamed).toContain('"name":null')
  })

  it('приглашения выключены — обещать нечего', async () => {
    await setSettings({ ...SETTINGS, referral: { ...SETTINGS.referral, enabled: false } })

    const friends = VenueFriends.parse((await get('friends')).body)
    expect(friends).toMatchObject({ reward: 0, circles: [] })
    await setSettings(SETTINGS)
  })
})
