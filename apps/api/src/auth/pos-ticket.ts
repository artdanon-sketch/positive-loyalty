import { createHmac } from 'node:crypto'

import jwt from 'jsonwebtoken'

/**
 * Билет входа из POSik (15.12.2026).
 *
 * Владелец: «в POSik есть переход в бэк-офис лояльности и опять требует пароль —
 * давай если я захожу через POSik, пароль чтобы не требовался».
 *
 * Сервер POSitive выписывает JWT (HS256) на минуту владельцу сети, вошедшему в
 * POSik, — по билету на каждую его точку. Мы меняем билет на обычную сессию
 * владельца заведения, связанного с точкой (`PosLink`); доступ человека записан в
 * `PosOwnerAccess` (`AuthService.confirmNetworkOwner`). Пароль — запасной путь, когда
 * выбрать владельца сами не можем (`AuthService.staffPosLink`). Сам билет живёт в
 * адресе только до первого обмена.
 *
 * КЛЮЧ ПОДПИСИ — ИЗ ДВУХ СЕКРЕТОВ. `HMAC(POS_LOYALTY_TICKET_SECRET, ключ связки)`.
 *  • Только общий секрет — и владелец аккаунта POSitive, вписавший в свою точку
 *    ЧУЖОЙ идентификатор связки (он не секрет), получил бы билет в чужое
 *    заведение лояльности — и попросил бы там привязку, подбирая пароли чужих
 *    сотрудников под видом законного пропуска.
 *  • Только ключ связки — и любой, кто его видел (его показывают владельцу при
 *    подключении кассы), выписывал бы себе вход владельца без сервера POSitive.
 *
 * Повтор ловит база, а не память процесса: `jti` становится id первой сессии
 * (`AuthService.staffPosTicketLogin`), второй обмен падает на первичном ключе —
 * при любом числе процессов API.
 */

export const POS_TICKET_ISSUER = 'positive-pos'
export const POS_TICKET_AUDIENCE = 'positive-loyalty-admin'
/** Дольше минуты билет не живёт, что бы ни написал выписавший. */
export const POS_TICKET_MAX_AGE_SECONDS = 60
/** Часы двух серверов расходятся; больше пяти секунд — уже не расхождение. */
const CLOCK_TOLERANCE_SECONDS = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface PosTicketClaims {
  /** Человек в POSitive (`user.id`). */
  readonly posUserId: string
  /** Точка POSitive, из которой нажали кнопку. Для аудита. */
  readonly posVenueId: string
  readonly jti: string
  /** POSitive ручается: это владелец сети этой точки (`own`). Нет поля — не владелец. */
  readonly isNetworkOwner: boolean
}

/** Отказ с причиной для лога. Наружу причина не уходит — там один 401. */
export class PosTicketError extends Error {}

/** Ключ подписи билета конкретной связки. Тот же расчёт у POSitive (`loyalty-ticket.ts`). */
export const posTicketKey = (ticketSecret: string, linkSecret: string): string =>
  createHmac('sha256', ticketSecret).update(`pos-admin-ticket:${linkSecret}`).digest('hex')

/**
 * Идентификатор связки из билета БЕЗ проверки подписи — чтобы найти ключ связки.
 * Ничему больше из непроверенного билета верить нельзя.
 */
export const peekMerchant = (ticket: string): string | null => {
  const payload = jwt.decode(ticket, { json: true })
  const mid: unknown = payload?.['mid']
  return typeof mid === 'string' && mid.length > 0 && mid.length <= 128 ? mid : null
}

const str = (raw: Record<string, unknown>, key: string): string => {
  const value = raw[key]
  if (typeof value !== 'string' || value.length === 0 || value.length > 320) {
    throw new PosTicketError(`в билете нет поля ${key}`)
  }
  return value
}

/** Подпись, издатель, адресат, срок и форма полей. Повтор проверяет база. */
export const verifyPosTicket = (ticket: string, key: string, now = Date.now()): PosTicketClaims => {
  let raw: Record<string, unknown>
  try {
    const payload = jwt.verify(ticket, key, {
      algorithms: ['HS256'],
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      clockTimestamp: Math.floor(now / 1000),
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      maxAge: POS_TICKET_MAX_AGE_SECONDS,
    })
    if (typeof payload !== 'object') {
      throw new Error('нагрузка не объект')
    }
    raw = payload
  } catch (error) {
    throw new PosTicketError(
      `подпись или срок: ${error instanceof Error ? error.message : 'неизвестно'}`,
    )
  }

  const jti = str(raw, 'jti')
  if (!UUID.test(jti)) {
    throw new PosTicketError('jti не uuid')
  }

  return {
    posUserId: str(raw, 'sub'),
    posVenueId: str(raw, 'vid'),
    jti: jti.toLowerCase(),
    isNetworkOwner: raw['own'] === true,
  }
}

/**
 * Пропуск на привязку: билет настоящий, но человек POSitive ещё не связан с
 * сотрудником заведения. Живёт десять минут — столько, чтобы набрать почту и
 * пароль, — и сам по себе ничего не открывает: привязка требует пароль.
 * Одноразовый тем же способом, что билет: в нём `jti` билета, и привязка
 * создаёт сессию с этим id — второй раз упрётся в первичный ключ.
 *
 * Ключ — свой, производный от `ACCESS_TOKEN_SECRET`: подписанный тем же
 * ключом пропуск с `tenantId` внутри гард принял бы за токен доступа.
 */
export interface PosLinkClaims {
  readonly tenantId: string
  readonly posUserId: string
  readonly posVenueId: string
  /** `jti` билета: привязка создаёт сессию с этим id, второй раз пропуск не сработает. */
  readonly jti: string
  /** Билет был владельца сети: после пароля человек получит и переключатель заведений. */
  readonly isNetworkOwner: boolean
}

const POS_LINK_AUDIENCE = 'positive-loyalty-pos-link'
const POS_LINK_TTL_SECONDS = 10 * 60

const posLinkKey = (accessSecret: string): string =>
  createHmac('sha256', accessSecret).update('pos-link-token').digest('hex')

export const signPosLinkToken = (accessSecret: string, claims: PosLinkClaims): string =>
  jwt.sign({ ...claims }, posLinkKey(accessSecret), {
    algorithm: 'HS256',
    audience: POS_LINK_AUDIENCE,
    expiresIn: POS_LINK_TTL_SECONDS,
  })

export const verifyPosLinkToken = (token: string, accessSecret: string): PosLinkClaims => {
  let raw: Record<string, unknown>
  try {
    const payload = jwt.verify(token, posLinkKey(accessSecret), {
      algorithms: ['HS256'],
      audience: POS_LINK_AUDIENCE,
    })
    if (typeof payload !== 'object') {
      throw new Error('нагрузка не объект')
    }
    raw = payload
  } catch (error) {
    throw new PosTicketError(
      `пропуск на привязку: ${error instanceof Error ? error.message : 'неизвестно'}`,
    )
  }
  return {
    tenantId: str(raw, 'tenantId'),
    posUserId: str(raw, 'posUserId'),
    posVenueId: str(raw, 'posVenueId'),
    jti: str(raw, 'jti'),
    isNetworkOwner: raw['isNetworkOwner'] === true,
  }
}
