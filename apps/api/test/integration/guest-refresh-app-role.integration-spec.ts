/**
 * ТЕСТ-СТРАЖ: ротация гостевого refresh под РОЛЬЮ ПРИЛОЖЕНИЯ.
 *
 * Круг 1, находка Б1: перезагрузка карты гостя выкидывала на вход всегда.
 * `GuestAuthService.refresh` читал гостя простым `prisma.guest.findFirst`, а под
 * positive_app (так API ходит в бою) политики `guest_self` / `tenant_isolation_select`
 * без объявленных app.guest_id / app.tenant_id строку не отдают. Сессия находилась,
 * гость — нет, refresh отклонялся, клиент стирал токены.
 *
 * Тест в guest-access этого не ловил и не мог: он ходит владельцем таблиц, а владельца
 * RLS не касается (подробно — шапка ledger-app-role). Поэтому здесь сервис поднят
 * на соединении positive_app, а строку подключения задаёт DATABASE_URL_TEST_APP_ROLE.
 */
import { Test, type TestingModule } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { resetEnvCache } from '../../src/common/config/env'
import { AuditService } from '../../src/core/audit.service'
import { LedgerEventsService } from '../../src/core/ledger-events.service'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'
import { VisitCardService } from '../../src/core/visit-card.service'
import { CardMergeService } from '../../src/identity/card-merge.service'
import { GuestAuthService } from '../../src/identity/guest-auth.service'

const SECRET = 'guest-refresh-app-role-secret-not-used-elsewhere'

const appRoleUrl = (): string => {
  const explicit = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    return explicit
  }
  throw new Error(
    'Не задан DATABASE_URL_TEST_APP_ROLE — строка подключения под ролью positive_app. ' +
      'Без неё RLS не проверяется: тесты ходят владельцем, а владельца политики не касаются.',
  )
}

let moduleRef: TestingModule
let auth: GuestAuthService
let prisma: PrismaService

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  resetEnvCache()

  const previous = process.env['DATABASE_URL']
  process.env['DATABASE_URL'] = appRoleUrl()
  try {
    moduleRef = await Test.createTestingModule({
      providers: [
        PrismaService,
        GuestAuthService,
        CardMergeService,
        LedgerService,
        LedgerEventsService,
        AuditService,
        VisitCardService,
      ],
    }).compile()
    await moduleRef.init()
  } finally {
    if (previous === undefined) {
      delete process.env['DATABASE_URL']
    } else {
      process.env['DATABASE_URL'] = previous
    }
  }

  auth = moduleRef.get(GuestAuthService)
  prisma = moduleRef.get(PrismaService)
}, 60_000)

afterAll(async () => {
  await moduleRef?.close()
})

const login = async (): Promise<{ refreshToken: string; guestId: string }> => {
  const phone = `+6694${String(Date.now()).slice(-7)}`
  const otp = await auth.requestOtp(phone, 'DEV')
  expect(otp.devCode).toBeDefined()
  const result = await auth.verifyOtp(otp.requestId, otp.devCode ?? '')
  return { refreshToken: result.refreshToken, guestId: result.guest.id }
}

describe('Гостевой refresh под positive_app', () => {
  it('оснастка не вырождена: без объявленного гостя строка гостя не видна', async () => {
    const { guestId } = await login()

    expect(await prisma.guest.findFirst({ where: { id: guestId } })).toBeNull()
  })

  it('refresh вошедшего гостя проходит и отдаёт того же гостя — карта переживает перезагрузку', async () => {
    const { refreshToken, guestId } = await login()

    const rotated = await auth.refresh(refreshToken)

    expect(rotated.guest.id).toBe(guestId)
    expect(rotated.refreshToken).not.toBe(refreshToken)

    // И цепочка продолжается: перезагрузка на следующий день тоже не выкидывает.
    const again = await auth.refresh(rotated.refreshToken)
    expect(again.guest.id).toBe(guestId)
  })

  it('отозванный refresh по-прежнему отклоняется', async () => {
    const { refreshToken } = await login()
    await auth.refresh((await auth.refresh(refreshToken)).refreshToken)

    await expect(auth.refresh(refreshToken)).rejects.toThrow()
  })
})
