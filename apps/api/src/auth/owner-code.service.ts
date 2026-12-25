import { randomBytes, randomInt, randomUUID } from 'node:crypto'

import { Injectable } from '@nestjs/common'
import { OWNER_CODE_LENGTH, OWNER_CODE_TTL_SECONDS } from '@positive/contracts'
import type { OwnerCodeCreated, OwnerCodeState } from '@positive/contracts'

/**
 * Коды подключения приложения «Владелец» (26.12.2026). docs/02, раздел 1.4.5.
 *
 * ТРИ ШАГА, И ВСЕ НУЖНЫ. Страница из POSik показывает код → телефон его вводит → на
 * странице подтверждают именно этот телефон. Угаданный или выманенный код сам ничего не
 * открывает: сессию телефон получает только после «Это мой телефон».
 *
 * В ПАМЯТИ, А НЕ В ТАБЛИЦЕ — как коды карты гостя (`GuestCardCodeService`): код живёт
 * две минуты, потеря при перезапуске стоит одного нового кода, а таблице нужна была бы
 * функция в обход RLS. ⚠ Цена та же: API должен быть одним экземпляром.
 *
 * ПЕРЕБОР. Восемь цифр, две минуты, один ввод; с одного адреса прощается
 * `IP_MISS_LIMIT` промахов за окно, на весь API — `GLOBAL_MISS_LIMIT`.
 */

export const IP_MISS_LIMIT = 10
export const GLOBAL_MISS_LIMIT = 500
const MISS_WINDOW_MS = 10 * 60_000
const TTL_MS = OWNER_CODE_TTL_SECONDS * 1_000

export interface OwnerCodeOwner {
  readonly tenantId: string
  readonly staffId: string
  readonly posOwnerId: string
}

interface Request {
  readonly id: string
  readonly owner: OwnerCodeOwner
  /** null — код уже ввели. */
  code: string | null
  claimToken: string | null
  device: string | null
  expiresAt: number
  allowed: boolean
  done: boolean
}

export type ClaimResult =
  | { readonly kind: 'claimed'; readonly claimToken: string; readonly expiresAt: number }
  | { readonly kind: 'missing' }
  | { readonly kind: 'limited' }

export type RedeemResult =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'ready'; readonly owner: OwnerCodeOwner; readonly id: string }

const sameOwner = (a: OwnerCodeOwner, b: OwnerCodeOwner): boolean =>
  a.tenantId === b.tenantId && a.staffId === b.staffId && a.posOwnerId === b.posOwnerId

@Injectable()
export class OwnerCodeService {
  private readonly requests = new Map<string, Request>()
  private readonly misses = new Map<string, number[]>()
  private globalMisses: number[] = []

  /** Новый код; прежний код этого владельца перестаёт действовать. */
  create(owner: OwnerCodeOwner, now = Date.now()): OwnerCodeCreated {
    this.sweep(now)
    for (const [id, request] of this.requests) {
      if (sameOwner(request.owner, owner)) this.requests.delete(id)
    }

    let code: string
    do {
      code = String(randomInt(10 ** OWNER_CODE_LENGTH)).padStart(OWNER_CODE_LENGTH, '0')
    } while (this.byCode(code) !== undefined)

    const id = randomUUID()
    const expiresAt = now + TTL_MS
    this.requests.set(id, {
      id,
      owner,
      code,
      claimToken: null,
      device: null,
      expiresAt,
      allowed: false,
      done: false,
    })

    return { id, code, expiresAt: new Date(expiresAt).toISOString() }
  }

  /** Что с кодом — для страницы, которая его показала. Чужой код неотличим от закрытого. */
  state(id: string, owner: OwnerCodeOwner, now = Date.now()): OwnerCodeState {
    const request = this.own(id, owner, now)
    if (request === undefined) return { status: 'CLOSED', device: null }

    const status = request.done
      ? 'DONE'
      : request.allowed
        ? 'ALLOWED'
        : request.claimToken === null
          ? 'WAITING'
          : 'ENTERED'

    return { status, device: request.device }
  }

  /** «Это мой телефон» или «Не мой». Решать нечего, пока код никто не ввёл. */
  decide(
    id: string,
    owner: OwnerCodeOwner,
    allow: boolean,
    now = Date.now(),
  ): { readonly device: string | null } | null {
    const request = this.own(id, owner, now)
    if (request === undefined || request.claimToken === null || request.done) return null

    if (allow) request.allowed = true
    else this.requests.delete(id)

    return { device: request.device }
  }

  /** Телефон ввёл код. Код гаснет сразу: второй с теми же цифрами — уже промах. */
  claim(code: string, device: string, ip: string, now = Date.now()): ClaimResult {
    const cutoff = now - MISS_WINDOW_MS
    const own = (this.misses.get(ip) ?? []).filter((at) => at > cutoff)
    this.globalMisses = this.globalMisses.filter((at) => at > cutoff)
    if (own.length >= IP_MISS_LIMIT || this.globalMisses.length >= GLOBAL_MISS_LIMIT) {
      return { kind: 'limited' }
    }

    const request = this.byCode(code)
    if (request === undefined || request.expiresAt <= now) {
      own.push(now)
      this.misses.set(ip, own)
      this.globalMisses.push(now)
      return { kind: 'missing' }
    }

    const claimToken = randomBytes(32).toString('base64url')
    request.code = null
    request.claimToken = claimToken
    request.device = device
    // Ввели на последней секунде — подтвердить тоже нужно успеть.
    request.expiresAt = now + TTL_MS

    return { kind: 'claimed', claimToken, expiresAt: request.expiresAt }
  }

  /** Телефон пришёл за входом. `ready` отдаётся один раз. */
  redeem(claimToken: string, now = Date.now()): RedeemResult {
    const request = [...this.requests.values()].find((item) => item.claimToken === claimToken)
    if (request === undefined || request.done || request.expiresAt <= now) {
      return { kind: 'closed' }
    }
    if (!request.allowed) return { kind: 'waiting' }

    request.done = true
    return { kind: 'ready', owner: request.owner, id: request.id }
  }

  private own(id: string, owner: OwnerCodeOwner, now: number): Request | undefined {
    const request = this.requests.get(id)
    return request !== undefined && request.expiresAt > now && sameOwner(request.owner, owner)
      ? request
      : undefined
  }

  private byCode(code: string): Request | undefined {
    return [...this.requests.values()].find((item) => item.code === code)
  }

  private sweep(now: number): void {
    for (const [id, request] of this.requests) {
      if (request.expiresAt <= now) this.requests.delete(id)
    }
    // Отметки идут по времени: устарела последняя — устарели все.
    for (const [ip, times] of this.misses) {
      if ((times.at(-1) ?? 0) <= now - MISS_WINDOW_MS) this.misses.delete(ip)
    }
  }
}
