import { z } from 'zod'

/**
 * Контракты аутентификации.
 * docs/02, раздел 1 · docs/05, разделы 2 и 3.
 */

/** Роли из docs/05, раздел 3. Матрица прав — там же. */
/**
 * `POS_LINK` — не человек, а сервер кассы POSitive POS: токен выдаётся по подписи
 * ключом связки (docs/02, раздел 3.10). Пускается только в `/v1/pos/*`.
 */
export const Role = z.enum(['CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN', 'POS_LINK'])
export type Role = z.infer<typeof Role>

/**
 * Вход кассира по PIN.
 *
 * ЗДЕСЬ НЕТ tenantId, И ЭТО ГЛАВНОЕ. Заведение определяется по устройству:
 * `deviceId` глобально уникален и зарегистрирован владельцем. Приняв tenantId
 * от клиента, мы дали бы перебирать заведения по разнице ответов.
 *
 * PIN опознаёт сотрудника внутри заведения — отдельного идентификатора
 * сотрудника в запросе тоже нет: на планшете у кассы его вводить некому.
 */
export const StaffPinLoginInput = z
  .object({
    /** Отпечаток устройства. Без регистрации владельцем PIN не принимается. */
    deviceId: z.string().min(8).max(200),
    /** Четыре и более цифр. Верхняя граница — чтобы не хешировать килобайт. */
    pin: z.string().min(4).max(32).regex(/^\d+$/, 'PIN состоит только из цифр'),
  })
  .strict()

export type StaffPinLoginInput = z.infer<typeof StaffPinLoginInput>

/**
 * Вход владельца и менеджера по почте и паролю.
 *
 * ЗДЕСЬ НЕТ tenantId — как и у входа по PIN. Заведение определяется по почте:
 * она глобально уникальна, и принимать заведение от клиента нельзя, иначе его
 * можно перебирать по разнице ответов.
 *
 * Почта опознаёт человека, пароль подтверждает. Это вход для тех, кто работает
 * с ноутбука или телефона; кассир за планшетом остаётся на устройстве и PIN.
 */
export const StaffEmailLoginInput = z
  .object({
    email: z.string().trim().toLowerCase().email('Введите почту').max(200),
    /** Пароль длиннее PIN: это доступ ко всем деньгам заведения. */
    password: z.string().min(8, 'Не короче восьми знаков').max(200),
  })
  .strict()

export type StaffEmailLoginInput = z.infer<typeof StaffEmailLoginInput>

/**
 * Вход из POSik по одноразовому билету — без пароля (15.12.2026).
 *
 * Билет выписывает сервер POSitive тому, кто уже вошёл в POSik и имеет там
 * право на лояльность. Живёт минуту, гасится первым обменом. Заведение и
 * человек определяются по билету, а не по телу запроса — как почта у входа
 * по паролю. Подробности: `apps/api/src/auth/pos-ticket.ts`.
 */
export const StaffPosTicketLoginInput = z
  .object({
    ticket: z.string().min(32).max(4096),
    /** Билеты остальных заведений того же владельца сети: каждый подписан своим ключом связки. */
    others: z.array(z.string().min(32).max(4096)).max(50).default([]),
  })
  .strict()

export type StaffPosTicketLoginInput = z.infer<typeof StaffPosTicketLoginInput>

/** Заведение владельца сети в переключателе бэк-офиса. */
export const OwnerVenue = z.object({ tenantId: z.string(), brandName: z.string() }).strict()

export type OwnerVenue = z.infer<typeof OwnerVenue>

/**
 * Перейти в другое СВОЁ заведение. `tenantId` здесь — просьба, а не доступ:
 * сервер ищет его среди заведений человека из токена и иначе отвечает 404.
 */
export const SwitchVenueInput = z.object({ tenantId: z.string().min(1).max(64) }).strict()

export type SwitchVenueInput = z.infer<typeof SwitchVenueInput>

/**
 * Привязка к POSik: пропуск из отказа `POS_TICKET_LINK_REQUIRED` плюс почта и
 * пароль сотрудника ЭТОГО заведения. Один раз — дальше вход из POSik без пароля.
 */
export const StaffPosLinkInput = z
  .object({
    linkToken: z.string().min(32).max(4096),
    email: z.string().trim().toLowerCase().email('Введите почту').max(200),
    password: z.string().min(8, 'Не короче восьми знаков').max(200),
  })
  .strict()

export type StaffPosLinkInput = z.infer<typeof StaffPosLinkInput>

export const RefreshInput = z
  .object({
    refreshToken: z.string().min(32).max(512),
  })
  .strict()

export type RefreshInput = z.infer<typeof RefreshInput>

const familyOf = (refreshToken: string): unknown => {
  try {
    const body = (refreshToken.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')
    return (JSON.parse(globalThis.atob(body)) as { familyId?: unknown }).familyId
  } catch {
    return undefined
  }
}

/**
 * Два refresh одного и того же входа? Подпись не проверяем: ответ нужен вкладке, чтобы отличить
 * «соседняя обновила тот же вход» от «вошли заново».
 */
export const isSameLogin = (one: string, other: string): boolean => {
  const family = familyOf(one)
  return typeof family === 'string' && family === familyOf(other)
}

/** Кто вошёл. Ни PIN, ни телефон целиком наружу не отдаются. */
export const AuthSubject = z
  .object({
    staffId: z.uuid(),
    displayName: z.string().min(1),
    role: Role,
    tenantId: z.uuid(),
  })
  .strict()

export type AuthSubject = z.infer<typeof AuthSubject>

export const AuthTokens = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    /** Срок жизни access в секундах. Кассиру — 8 часов (docs/05, раздел 2). */
    expiresIn: z.number().int().positive(),
    subject: AuthSubject,
  })
  .strict()

export type AuthTokens = z.infer<typeof AuthTokens>
