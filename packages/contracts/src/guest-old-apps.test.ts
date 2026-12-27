import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import * as contracts from './index.js'

/**
 * Приложения гостя, которые уже на телефонах, разбирают ответы схемами СВОЕЙ сборки.
 * Изменили схему ответа — старая сборка должна по-прежнему его понимать, иначе гость
 * вместо карты увидит ошибку (16.12.2026, поле `partner` в кошельке).
 *
 * УПАЛ ТЕСТ НА НОВОМ ПОЛЕ — отдавайте его только по НОВОМУ параметру запроса, которого
 * старые сборки не шлют, и впишите в `BY_REQUEST`. Что сервер так и делает, проверяет
 * `apps/api/test/integration/guest-old-apps.integration-spec.ts`.
 */
const BY_REQUEST: Readonly<Record<string, string>> = {
  'GuestWallet.memberships[].partner': 'wallet?partner=1',
  'GuestWallet.memberships[].sharedPoints': 'wallet?shared=1',
  'GuestWallet.pointsIntent': 'wallet?intent=1',
  'GuestWallet.memberships[].visits': 'wallet?visits=1',
  'GuestWallet.vouchers[].special': 'wallet?offers=1',
  'GuestVenueDirectory.items[].vertical': 'venues?detail=2 — сборка 151 просит detail=1',
}

interface Schema {
  readonly type?: string
  readonly properties?: Readonly<Record<string, Schema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: unknown
  readonly items?: Schema
  readonly anyOf?: readonly Schema[]
  readonly enum?: readonly unknown[]
  readonly const?: unknown
  readonly default?: unknown
}

interface Snapshot {
  readonly schemas: Readonly<Record<string, readonly Schema[]>>
  readonly builds: Readonly<Record<string, { readonly schemas: Readonly<Record<string, number>> }>>
}

const snapshot = JSON.parse(
  readFileSync(join(__dirname, '../fixtures/guest-old-apps.json'), 'utf8'),
) as Snapshot

const valuesOf = (schema: Schema): readonly unknown[] | null =>
  schema.enum ?? (schema.const === undefined ? null : [schema.const])

/** Что в нынешнем ответе старая схема не примет. */
const breaks = (old: Schema, now: Schema, at: string): string[] => {
  if (old.anyOf !== undefined || now.anyOf !== undefined) {
    const was = old.anyOf ?? [old]
    return (now.anyOf ?? [now]).flatMap((option) => {
      const tries = was.map((item) => breaks(item, option, at))
      return (
        tries.find((found) => found.length === 0) ??
        tries.sort((a, b) => a.length - b.length)[0] ??
        []
      )
    })
  }

  if (old.type !== undefined && old.type !== now.type) {
    return [`${at}: был ${old.type}, стал ${now.type ?? 'любым'}`]
  }

  const allowed = valuesOf(old)
  const values = valuesOf(now)
  // `default` у перечисления — `.catch()`: незнакомое значение сборка заменит сама.
  if (allowed !== null && old.default === undefined) {
    const extra = values?.filter((value) => !allowed.includes(value)) ?? ['любое значение']
    if (extra.length > 0) {
      return [`${at}: новое значение ${extra.map(String).join(', ')}`]
    }
  }

  const found: string[] = []
  if (old.items !== undefined && now.items !== undefined) {
    found.push(...breaks(old.items, now.items, `${at}[]`))
  }

  const fields = now.properties ?? {}
  for (const [name, field] of Object.entries(fields)) {
    const was = old.properties?.[name]
    const path = `${at}.${name}`
    if (was !== undefined) {
      found.push(...breaks(was, field, path))
    } else if (old.additionalProperties === false && BY_REQUEST[path] === undefined) {
      found.push(`${path}: новое поле`)
    }
  }
  for (const name of old.required ?? []) {
    if (now.required?.includes(name) !== true) {
      found.push(`${at}.${name}: больше не обязательно`)
    }
  }

  return found
}

describe('Ответы гостю понятны сборкам, которые уже на телефонах', () => {
  for (const [build, { schemas }] of Object.entries(snapshot.builds)) {
    it(`сборка ${build}`, () => {
      const found = Object.entries(schemas).flatMap(([name, index]) => {
        const now = (contracts as Record<string, unknown>)[name] as z.ZodType | undefined
        const old = snapshot.schemas[name]?.[index]
        if (now === undefined || old === undefined) {
          return [`${name}: ответа больше нет`]
        }
        return breaks(old, z.toJSONSchema(now, { io: 'input' }) as Schema, name)
      })

      expect(found).toEqual([])
    })
  }

  it('проверка ловит новое поле, новое значение, null и пропажу', () => {
    const old: Schema = {
      type: 'object',
      additionalProperties: false,
      properties: {
        a: { type: 'string', enum: ['X'] },
        b: { type: 'string' },
        c: { type: 'number' },
      },
      required: ['a', 'b', 'c'],
    }
    const now: Schema = {
      type: 'object',
      additionalProperties: false,
      properties: {
        a: { type: 'string', enum: ['X', 'Y'] },
        b: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        d: { type: 'boolean' },
      },
      required: ['a', 'b'],
    }

    expect(breaks(old, now, 'R')).toEqual([
      'R.a: новое значение Y',
      'R.b: был string, стал null',
      'R.d: новое поле',
      'R.c: больше не обязательно',
    ])
  })
})
