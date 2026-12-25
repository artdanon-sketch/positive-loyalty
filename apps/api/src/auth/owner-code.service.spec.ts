import { describe, expect, it } from 'vitest'

import { deviceLabel } from './device-label'
import { IP_MISS_LIMIT, OwnerCodeService } from './owner-code.service'

const owner = { tenantId: 'kefir', staffId: 'владелец', posOwnerId: 'человек' }
const other = { ...owner, posOwnerId: 'другой' }
const T0 = 1_000_000
const claimed = (codes: OwnerCodeService, code: string, now = T0): string => {
  const result = codes.claim(code, 'iPhone', '1.1.1.1', now)
  if (result.kind !== 'claimed') throw new Error(result.kind)
  return result.claimToken
}

describe('Коды подключения приложения «Владелец»', () => {
  it('код → подтверждение → один вход', () => {
    const codes = new OwnerCodeService()
    const { id, code } = codes.create(owner, T0)
    expect(code).toMatch(/^\d{8}$/)
    expect(codes.state(id, owner, T0)).toEqual({ status: 'WAITING', device: null })

    const token = claimed(codes, code)
    expect(codes.state(id, owner, T0)).toEqual({ status: 'ENTERED', device: 'iPhone' })
    expect(codes.redeem(token, T0)).toEqual({ kind: 'waiting' })

    codes.decide(id, owner, true, T0)
    expect(codes.redeem(token, T0)).toEqual({ kind: 'ready', owner, id })
    expect(codes.redeem(token, T0)).toEqual({ kind: 'closed' })
    expect(codes.state(id, owner, T0).status).toBe('DONE')
  })

  it('код срабатывает один раз и живёт две минуты', () => {
    const codes = new OwnerCodeService()
    const first = codes.create(owner, T0)
    claimed(codes, first.code)
    expect(codes.claim(first.code, 'iPhone', '2.2.2.2', T0)).toEqual({ kind: 'missing' })

    const second = codes.create(owner, T0)
    expect(codes.claim(second.code, 'iPhone', '2.2.2.2', T0 + 120_000).kind).toBe('missing')
  })

  it('«Не мой» и новый код закрывают прежний', () => {
    const codes = new OwnerCodeService()
    const first = codes.create(owner, T0)
    const token = claimed(codes, first.code)
    codes.decide(first.id, owner, false, T0)
    expect(codes.redeem(token, T0)).toEqual({ kind: 'closed' })

    const second = codes.create(owner, T0)
    codes.create(owner, T0)
    expect(codes.claim(second.code, 'iPhone', '1.1.1.1', T0)).toEqual({ kind: 'missing' })
  })

  it('чужой код не виден и не подтверждается; раньше ввода решать нечего', () => {
    const codes = new OwnerCodeService()
    const { id, code } = codes.create(owner, T0)
    expect(codes.decide(id, owner, true, T0)).toBeNull()
    claimed(codes, code)
    expect(codes.state(id, other, T0).status).toBe('CLOSED')
    expect(codes.decide(id, other, true, T0)).toBeNull()
  })

  it('перебор упирается в лимит адреса, другой адрес при этом работает', () => {
    const codes = new OwnerCodeService()
    const { code } = codes.create(owner, T0)
    const wrong = code === '00000000' ? '00000001' : '00000000'
    for (let i = 0; i < IP_MISS_LIMIT; i++) {
      expect(codes.claim(wrong, 'iPhone', '6.6.6.6', T0).kind).toBe('missing')
    }
    expect(codes.claim(code, 'iPhone', '6.6.6.6', T0)).toEqual({ kind: 'limited' })
    expect(codes.claim(code, 'iPhone', '1.1.1.1', T0).kind).toBe('claimed')
  })
})

describe('Название устройства', () => {
  it.each([
    [
      'Mozilla/5.0 (Linux; Android 14; SM-S911B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120 Mobile Safari/537.36',
      'Android, SM-S911B',
    ],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/120 Mobile', 'Android, Chrome'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', 'iPhone, Safari'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36', 'Windows, Chrome'],
    [null, 'Неизвестное устройство'],
  ])('%s', (ua, label) => {
    expect(deviceLabel(ua)).toBe(label)
  })
})
