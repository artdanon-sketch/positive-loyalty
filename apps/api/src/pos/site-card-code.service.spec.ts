import { UnauthorizedException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import { TenantContext } from '../common/tenant/tenant-context'
import type { PrismaService } from '../core/prisma.service'

import type { PosService } from './pos.service'
import { SiteCardCodeService } from './site-card-code.service'

const KEY = `Bearer plsk_${'a'.repeat(43)}`

function make(tenants: Array<{ tenantId: string; brandName: string }>) {
  const enrolled: string[] = []
  const tx = (tenantId: string) => ({
    membership: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(() => {
        enrolled.push(tenantId)
        return Promise.resolve({ id: `m-${tenantId}` })
      }),
    },
  })
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue(tenants),
    forTenant: vi.fn(async (tenantId: string, fn: (t: unknown) => Promise<unknown>) =>
      fn(tx(tenantId)),
    ),
  } as unknown as PrismaService
  const seen: Array<string | undefined> = []
  const pos = {
    findGuestByCardCode: vi.fn((code: string) => {
      seen.push(TenantContext.get()?.tenantId)
      if (code !== '482173') return Promise.reject(new Error('not found'))
      return Promise.resolve({
        membershipId: 'm-1',
        guestId: 'g-1',
        displayName: 'Анна Котова',
        points: 124000,
      })
    }),
  } as unknown as PosService
  return { svc: new SiteCardCodeService(prisma, pos), prisma, seen, enrolled }
}

describe('SiteCardCodeService', () => {
  it('ключ не той формы — 401 и база не спрошена', async () => {
    const { svc, prisma } = make([{ tenantId: 't1', brandName: 'Kefir' }])
    await expect(svc.resolve('Bearer nope', '482173')).rejects.toBeInstanceOf(UnauthorizedException)
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
  })

  it('ключ отозван (заведений нет) — 401', async () => {
    const { svc } = make([])
    await expect(svc.resolve(KEY, '482173')).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('ищет кассовым путём под заведением кухни, имя не целиком', async () => {
    const { svc, seen } = make([
      { tenantId: 't-thai', brandName: 'ThaiNuki' },
      { tenantId: 't-kefir', brandName: 'Kefir' },
    ])
    const got = await svc.resolve(KEY, '482173', 'kefir')
    expect(seen).toEqual(['t-kefir'])
    expect(got).toEqual({
      membershipId: 'm-1',
      name: 'Ан•• К.',
      points: 124000,
      venue: { id: 't-kefir', name: 'Kefir' },
    })
  })

  it('КОРЗИНА ПОМЕНЯЕТСЯ: гость оформлен и во второй кухне сайта — её касса найдёт его по карте', async () => {
    const { svc, enrolled } = make([
      { tenantId: 't-thai', brandName: 'ThaiNuki' },
      { tenantId: 't-kefir', brandName: 'Kefir' },
    ])
    await svc.resolve(KEY, '482173', 'kefir')
    expect(enrolled).toEqual(['t-thai'])
  })

  it('отказ кассового поиска уходит наружу как есть', async () => {
    const { svc } = make([{ tenantId: 't1', brandName: 'Kefir' }])
    await expect(svc.resolve(KEY, '111111')).rejects.toThrow('not found')
  })
})
