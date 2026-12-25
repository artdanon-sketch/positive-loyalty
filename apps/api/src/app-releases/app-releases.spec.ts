import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { AppReleaseResponse, WebReleaseResponse } from '@positive/contracts'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TenantGuard } from '../common/tenant/tenant.guard'

import { AppReleasesModule } from './app-releases.module'
import { AppReleasesService, RELEASES_BASE } from './app-releases.service'

const MANIFEST = {
  app: 'guest',
  build: 57,
  apkUrl: `${RELEASES_BASE}/android-guest/positive-guest-57.apk`,
}

const WEB = {
  app: 'guest',
  build: 58,
  shell: 1,
  sha256: '0f'.repeat(32),
  signature: 'ab'.repeat(256),
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

describe('GET /app-releases/:app', () => {
  let app: INestApplication
  let server: Server
  const github = vi.fn<typeof fetch>()

  beforeEach(async () => {
    github.mockReset()
    vi.stubGlobal('fetch', github)

    // Глобальный гвард тенанта — как в AppModule: без @Public() маршрут отдал бы 401.
    const moduleRef = await Test.createTestingModule({
      imports: [AppReleasesModule],
      providers: [{ provide: APP_GUARD, useClass: TenantGuard }],
    }).compile()

    app = moduleRef.createNestApplication()
    await app.init()
    server = app.getHttpServer() as Server
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await app.close()
  })

  it('без токена отдаёт манифест из релиза', async () => {
    github.mockResolvedValue(json(MANIFEST))

    const response = await request(server).get('/app-releases/guest').expect(200)

    expect(AppReleaseResponse.parse(response.body)).toEqual(MANIFEST)
    expect(github.mock.calls[0]?.[0]).toBe(`${RELEASES_BASE}/android-guest/latest.json`)
    // Читает и страница скачивания с чужого домена.
    expect(response.headers['access-control-allow-origin']).toBe('*')
  })

  it('неизвестное приложение — 400, на GitHub не ходит', async () => {
    await request(server).get('/app-releases/ios').expect(400)

    expect(github).not.toHaveBeenCalled()
  })

  it('релиз не опубликован — 404 RELEASE_NOT_FOUND', async () => {
    github.mockResolvedValue(new Response('Not Found', { status: 404 }))

    const response = await request(server).get('/app-releases/owner').expect(404)

    expect((response.body as { error: { code: string } }).error.code).toBe('RELEASE_NOT_FOUND')
  })

  it('экраны без APK — своим адресом и без токена', async () => {
    // `commit` кладёт CI для себя — телефону он не уходит.
    github.mockResolvedValue(json({ ...WEB, commit: 'abc' }))

    const response = await request(server).get('/app-releases/guest/web').expect(200)

    expect(WebReleaseResponse.parse(response.body)).toEqual({
      ...WEB,
      url: `${RELEASES_BASE}/android-guest/positive-guest-web-58.zip`,
    })
    expect(github.mock.calls[0]?.[0]).toBe(`${RELEASES_BASE}/android-guest/positive-guest-web.json`)
    await request(server).get('/app-releases/ios/web').expect(400)
  })

  it('описание чужого приложения или без подписи — 404', async () => {
    github.mockResolvedValueOnce(json(WEB))
    await request(server).get('/app-releases/owner/web').expect(404)

    github.mockResolvedValueOnce(json({ ...WEB, signature: '' }))
    await request(server).get('/app-releases/guest/web').expect(404)
  })
})

describe('AppReleasesService', () => {
  const github = vi.fn<typeof fetch>()

  beforeEach(() => {
    github.mockReset()
    vi.stubGlobal('fetch', github)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('десять запросов подряд — один поход на GitHub', async () => {
    github.mockResolvedValue(json(MANIFEST))
    const service = new AppReleasesService()

    await Promise.all(Array.from({ length: 10 }, () => service.latest('guest', 1_000)))

    expect(github).toHaveBeenCalledTimes(1)
  })

  it('через 10 минут спрашивает заново', async () => {
    github.mockImplementation(() => Promise.resolve(json(MANIFEST)))
    const service = new AppReleasesService()

    await service.latest('guest', 0)
    await service.latest('guest', 10 * 60_000 + 1)

    expect(github).toHaveBeenCalledTimes(2)
  })

  it('неудачу помнит минуту, а не десять', async () => {
    github.mockImplementation(() => Promise.reject(new TypeError('fetch failed')))
    const service = new AppReleasesService()

    expect(await service.latest('guest', 0)).toBeNull()
    expect(await service.latest('guest', 30_000)).toBeNull()
    expect(github).toHaveBeenCalledTimes(1)

    await service.latest('guest', 60_001)
    expect(github).toHaveBeenCalledTimes(2)
  })

  it('ссылка на файл не из релиза этого приложения — не отдаёт', async () => {
    const service = new AppReleasesService()

    github.mockResolvedValueOnce(
      json({ ...MANIFEST, apkUrl: 'https://evil.example.com/positive-guest.apk' }),
    )
    expect(await service.latest('guest', 0)).toBeNull()

    github.mockResolvedValueOnce(json({ ...MANIFEST, app: 'owner' }))
    expect(await service.latest('owner', 0)).toBeNull()
  })

  it('ссылка не по точному шаблону — не отдаёт: «..», %-кодирование, чужой номер', async () => {
    const service = new AppReleasesService()
    const tries = [
      `${RELEASES_BASE}/android-guest/../android-owner/positive-guest-57.apk`,
      `${RELEASES_BASE}/android-guest/positive-guest-57.apk%2F..`,
      `${RELEASES_BASE}/android-guest/positive-guest-56.apk`,
      `${RELEASES_BASE}/android-guest/positive-guest.apk`,
    ]

    for (const [i, apkUrl] of tries.entries()) {
      github.mockResolvedValueOnce(json({ ...MANIFEST, apkUrl }))
      expect(await service.latest('guest', i * 60_000 + 1)).toBeNull()
    }
  })

  it('GitHub прилёг — отдаёт последний удачный ответ', async () => {
    const service = new AppReleasesService()

    github.mockResolvedValueOnce(json(MANIFEST))
    expect(await service.latest('guest', 0)).toEqual(MANIFEST)

    github.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await service.latest('guest', 10 * 60_000 + 1)).toEqual(MANIFEST)
  })

  it('битый манифест — null, а не исключение', async () => {
    github.mockResolvedValue(new Response('<html>', { status: 200 }))

    expect(await new AppReleasesService().latest('cashier', 0)).toBeNull()
  })
})
