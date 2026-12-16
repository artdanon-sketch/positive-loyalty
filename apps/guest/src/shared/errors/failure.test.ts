import { describe, expect, it } from 'vitest'

import { ApiError, ContractError, NetworkError } from '../api/api-client'
import { failureOf, failureRef } from './failure'

describe('Номер ошибки', () => {
  it('ОДНА И ТА ЖЕ БЕДА — ОДИН НОМЕР, В ТОМ ЧИСЛЕ ПОСЛЕ ПЕРЕЗАГРУЗКИ СТРАНИЦЫ', () => {
    const wallet = (): ContractError =>
      new ContractError('GET /guest/wallet', 'points: invalid_type')

    expect(failureRef(wallet())).toBe(failureRef(wallet()))
    expect(failureRef(wallet())).toMatch(/^[2-9A-HJ-NP-Z]{4}$/)
    expect(failureRef(wallet())).not.toBe(
      failureRef(new ContractError('GET /guest/venues', 'points: invalid_type')),
    )
  })

  it('нет связи и истёкший вход — без номера; отказ на самом входе — не «вход истёк»', () => {
    expect(failureRef(new NetworkError('GET /guest/wallet'))).toBeNull()
    const refused = (path: string): ApiError => new ApiError(401, 'UNAUTHORIZED', 'нет', path)
    expect(failureOf(refused('GET /guest/wallet'))).toBe('session')
    expect(failureOf(refused('POST /auth/otp/refresh'))).toBe('session')
    expect(failureOf(refused('POST /auth/otp/verify'))).toBe('other')
  })
})
