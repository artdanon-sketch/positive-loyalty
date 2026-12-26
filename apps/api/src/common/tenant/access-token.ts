import jwt from 'jsonwebtoken'

import { AccessTokenInvalidError } from './tenant.errors'

/**
 * Разбор access-токена.
 *
 * ЧТО ЭТО СЕЙЧАС И ЧТО БУДЕТ ПОТОМ. Выпуск токенов — OTP гостю, PIN кассиру,
 * refresh — это отдельная задача Среза 1. Здесь только ПРОВЕРКА: изоляция
 * тенантов не может ждать аутентификацию, потому что без неё любой эндпоинт,
 * написанный до неё, придётся переписывать.
 *
 * Своя реализация JWT сознательно не писалась. Ручной разбор подписи — классический
 * способ получить alg=none, сравнение подписи через `===` и отсутствие проверки exp.
 * Взята зрелая библиотека, ESM-only `jose` не подошла: apps/api собирается в CommonJS.
 */

/** Алгоритм зафиксирован списком. Без этого возможна подмена alg на none или на RS256. */
const ALLOWED_ALGORITHMS: jwt.Algorithm[] = ['HS256']

/** Полезная нагрузка, на которую опирается изоляция. */
export interface AccessTokenClaims {
  readonly tenantId: string
  readonly actorId: string | null
  readonly role: string | null
  /** Владелец сети POSitive, вошедший билетом. Нет — обычный вход в одно заведение. */
  readonly posOwnerId?: string | null
  /** Планшет программы кассира, с которого вошли (`TillTablet`). Нет — другое устройство. */
  readonly tabletId?: string | null
  /** Цепочка сессии: погасили её — токен умирает сразу, а не через восемь часов. */
  readonly familyId?: string | null
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

/**
 * Проверяет подпись и срок, возвращает притязания.
 *
 * Бросает `AccessTokenInvalidError` на любой отказ. Наружу это должно
 * превращаться в общий `401` без деталей: разница между «просрочен» и «подпись
 * не сошлась» — это подсказка тому, кто подбирает.
 */
export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  if (!isNonEmptyString(secret)) {
    // Не «пропускаем всех», а падаем: пустой секрет означает, что проверки нет вообще.
    throw new AccessTokenInvalidError('секрет подписи не сконфигурирован')
  }

  let payload: unknown
  try {
    payload = jwt.verify(token, secret, {
      algorithms: ALLOWED_ALGORITHMS,
      // clockTolerance по умолчанию 0: расхождение часов лечится NTP, а не окном приёма.
    })
  } catch (error) {
    throw new AccessTokenInvalidError(error instanceof Error ? error.message : 'разбор не удался')
  }

  if (typeof payload !== 'object' || payload === null) {
    throw new AccessTokenInvalidError('полезная нагрузка не является объектом')
  }

  const claims = payload as Record<string, unknown>

  if (!isNonEmptyString(claims['tenantId'])) {
    throw new AccessTokenInvalidError('в токене нет tenantId')
  }

  return {
    tenantId: claims['tenantId'],
    actorId: isNonEmptyString(claims['actorId']) ? claims['actorId'] : null,
    role: isNonEmptyString(claims['role']) ? claims['role'] : null,
    posOwnerId: isNonEmptyString(claims['posOwnerId']) ? claims['posOwnerId'] : null,
    tabletId: isNonEmptyString(claims['tabletId']) ? claims['tabletId'] : null,
    familyId: isNonEmptyString(claims['familyId']) ? claims['familyId'] : null,
  }
}

/**
 * Выпуск токена.
 *
 * Нужен тестам изоляции и локальной отладке. Настоящий выпуск — с ролями,
 * refresh и отзывом — приедет с задачей аутентификации.
 */
export function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  expiresInSeconds = 900,
): string {
  return jwt.sign({ ...claims }, secret, {
    algorithm: 'HS256',
    expiresIn: expiresInSeconds,
  })
}

/** Достаёт токен из заголовка. Схема ровно `Bearer`, регистр не важен. */
export function readBearerToken(header: string | undefined): string | null {
  if (!isNonEmptyString(header)) {
    return null
  }

  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match?.[1]?.trim() ?? null
}

/**
 * Гостевые токены. Отдельные функции, а не третье поле в staff-токене:
 * у гостя нет ни tenantId, ни роли, и смешение двух форм в одном verify
 * закончилось бы токеном «и того и другого» после первого рефакторинга.
 * `kind` внутри полезной нагрузки не даёт подсунуть гостевой токен туда,
 * где ждут сотрудника, и наоборот.
 */

export interface GuestTokenClaims {
  readonly guestId: string
}

const GUEST_KIND = 'guest'
const GUEST_QR_KIND = 'guest-qr'

const verifyKind = (token: string, secret: string, kind: string): GuestTokenClaims => {
  let payload: unknown
  try {
    payload = jwt.verify(token, secret, { algorithms: ALLOWED_ALGORITHMS })
  } catch (error) {
    throw new AccessTokenInvalidError(error instanceof Error ? error.message : 'разбор не удался')
  }

  const raw = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
    string,
    unknown
  >

  if (raw['kind'] !== kind || !isNonEmptyString(raw['guestId'])) {
    throw new AccessTokenInvalidError('не гостевой токен нужного вида')
  }

  return { guestId: raw['guestId'] }
}

/** Access-токен гостя. TTL 15 минут (docs/05, раздел 2). */
export function signGuestToken(
  claims: GuestTokenClaims,
  secret: string,
  expiresInSeconds = 900,
): string {
  return jwt.sign({ kind: GUEST_KIND, ...claims }, secret, {
    algorithm: 'HS256',
    expiresIn: expiresInSeconds,
  })
}

export function verifyGuestToken(token: string, secret: string): GuestTokenClaims {
  return verifyKind(token, secret, GUEST_KIND)
}

/**
 * Токен «мой QR» — то, что гость показывает кассе. Короткоживущий и отдельного
 * вида: перехваченный с экрана код не годится ни для входа, ни для API гостя.
 */
export function signGuestQrToken(
  claims: GuestTokenClaims,
  secret: string,
  expiresInSeconds = 300,
): string {
  return jwt.sign({ kind: GUEST_QR_KIND, ...claims }, secret, {
    algorithm: 'HS256',
    expiresIn: expiresInSeconds,
  })
}

export function verifyGuestQrToken(token: string, secret: string): GuestTokenClaims {
  return verifyKind(token, secret, GUEST_QR_KIND)
}
