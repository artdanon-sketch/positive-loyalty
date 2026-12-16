import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import {
  CatalogPictureUploaded,
  InvitePreview,
  InvitePreviewDetail,
  VenueBrand,
  VenueShowcase,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/** Логотип, фото и цвет заведения. docs/02, раздел 5.6.14. */

const SECRET = 'tenant-brand-secret-not-used-anywhere-else'
/** Наименьший настоящий PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

let app: INestApplication
let prisma: PrismaService
let venue: string
let other: string

const server = (): Server => app.getHttpServer() as Server
const token = (tenantId: string, role = 'OWNER'): string =>
  `Bearer ${signAccessToken({ tenantId, actorId: null, role }, SECRET)}`
const put = (path: string, body: object, auth = token(venue)) =>
  request(server()).put(`/v1/admin/settings/brand/${path}`).set('Authorization', auth).send(body)

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)
  venue = await createTenant(prisma)
  other = await createTenant(prisma)
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Вывеска заведения', () => {
  it('ЗАГРУЗИЛИ ЛОГОТИП — ЕГО ВИДНО ДО ВХОДА, С ЦВЕТОМ ШАПКИ; АДРЕС КЭШИРУЕТСЯ НАВСЕГДА', async () => {
    const saved = await put('images/logo', { data: PNG, edge: 'BLEND', color: '#0A9BE8' }).expect(
      200,
    )
    const brand = VenueBrand.parse(saved.body)
    expect(brand).toMatchObject({ color: '#0a9be8', logo: { edge: 'BLEND' }, cover: null })

    const image = await request(server())
      .get(`/v1${brand.logo?.path ?? ''}`)
      .expect(200)
    expect(image.headers['content-type']).toBe('image/png')
    expect(image.headers['cache-control']).toContain('immutable')
    expect(image.headers['cross-origin-resource-policy']).toBe('cross-origin')
    expect((image.body as Buffer).equals(Buffer.from(PNG, 'base64'))).toBe(true)

    const stale = await request(server()).get(`/v1/venues/${venue}/brand/logo?v=old`).expect(200)
    expect(stale.headers['cache-control']).not.toContain('immutable')
  })

  it('СТАРЫЕ СБОРКИ ПОЛУЧАЮТ ПРЕЖНИЙ ОТВЕТ, НОВЫЙ ЭКРАН — ВЫВЕСКУ И СТАВКУ', async () => {
    const path = `/v1/guest/venues/${venue}/invite-preview`
    const old = await request(server()).get(path).expect(200)
    // Строгая схема сборок 157–171: лишнее поле уронило бы им экран.
    expect(InvitePreview.parse(old.body)).toEqual(old.body)

    const detail = InvitePreviewDetail.parse(
      (await request(server()).get(`${path}?detail=1`).expect(200)).body,
    )
    expect(detail.brand?.color).toBe('#0a9be8')
    expect(detail.earnRate).toBeGreaterThanOrEqual(0)
  })

  it('вывеска не трогает настройки программы: их читает касса', async () => {
    const tenant = await prisma.forTenant(venue, (tx) =>
      tx.tenant.findUniqueOrThrow({ where: { id: venue }, select: { settings: true } }),
    )
    expect(JSON.stringify(tenant.settings)).not.toContain('brand')
  })

  it('чужое заведение вывеску не меняет — ни через API, ни в самой базе', async () => {
    await put('color', { color: '#ff0000' }, token(other)).expect(200)
    const mine = await request(server())
      .get('/v1/admin/settings/brand')
      .set('Authorization', token(venue))
    expect((mine.body as { color: string }).color).toBe('#0a9be8')

    // Тесты ходят суперпользователем, мимо политик, — поэтому роль приложения явно.
    const touched = await prisma.forTenant(other, async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE positive_app`
      return tx.tenantBrand.updateMany({ where: { tenantId: venue }, data: { color: '#000000' } })
    })
    expect(touched.count).toBe(0)
  })

  it('не картинка, слишком большая, кассир — отказ', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')
    await put('images/logo', { data: svg.toString('base64') }).expect(400)
    await put('images/cover', { data: 'A'.repeat(93_400) }).expect(400)
    await put('images/other', { data: PNG }).expect(400)
    await put('color', { color: 'red' }).expect(400)
    await put('color', { color: null }, token(venue, 'CASHIER')).expect(403)
  })

  it('убрали логотип — картинки нет, цвет остался', async () => {
    const response = await request(server())
      .delete('/v1/admin/settings/brand/images/logo')
      .set('Authorization', token(venue))
      .expect(200)
    expect(response.body).toEqual({ color: '#0a9be8', logo: null, cover: null })
    await request(server()).get(`/v1/venues/${venue}/brand/logo`).expect(404)
  })

  it('ФОТО НАГРАДЫ ФАЙЛОМ: АДРЕС — ПО САМОМУ ФОТО, ВИДНО БЕЗ ВХОДА; ЗАГРУЖАЕТ ТОЛЬКО ВЛАДЕЛЕЦ', async () => {
    const upload = (data: string, auth = token(venue)) =>
      request(server()).post('/v1/admin/catalog/pictures').set('Authorization', auth).send({ data })

    const { path } = CatalogPictureUploaded.parse((await upload(PNG).expect(201)).body)
    // То же фото второй раз — та же строка, а не ошибка.
    expect((await upload(PNG).expect(201)).body).toEqual({ path })

    for (const attempt of ['из базы', 'из памяти']) {
      const image = await request(server()).get(`/v1${path}`).expect(200)
      expect(image.headers['content-type'], attempt).toBe('image/png')
      expect(image.headers['cache-control']).toContain('immutable')
      expect((image.body as Buffer).equals(Buffer.from(PNG, 'base64'))).toBe(true)
    }

    await request(server())
      .get(`/v1${path.replace(venue, other)}`)
      .expect(404)
    await upload(PNG, token(venue, 'CASHIER')).expect(403)
    await upload(Buffer.from('<svg onload="x"></svg>').toString('base64')).expect(400)
  })

  it('экран входа: только заведения, включившие показ', async () => {
    const response = await request(server()).get('/v1/venues/showcase').expect(200)
    const { items } = VenueShowcase.parse(response.body)
    expect(items.length).toBeLessThanOrEqual(6)
    expect(items.map((item) => item.tenantId)).not.toContain(venue)
  })
})
