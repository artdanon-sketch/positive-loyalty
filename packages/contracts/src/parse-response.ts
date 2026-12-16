import type { z, ZodType } from 'zod'

/**
 * Разбор ответа сервера терпимо к незнакомым полям.
 *
 * ЗАЧЕМ. Экраны живут на телефоне, пока гость не обновит приложение, а сервер
 * меняется сразу у всех. 16.12.2026 в кошельке появилось поле `partner`, строгая
 * схема старых сборок его отвергла — и вместо карты с кодом гость видел ошибку.
 *
 * Незнакомое поле — не поломка: оно для сборок новее, здесь его просто нет.
 * Пропавшее или испорченное поле по-прежнему ошибка. ЗАПРОСЫ разбираются строго,
 * как и раньше: там лишнее поле — попытка записать то, что нельзя.
 */
export function parseResponse<T>(schema: ZodType<T>, payload: unknown): T {
  const first = schema.safeParse(payload)
  if (first.success) {
    return first.data
  }

  let rest: unknown = structuredClone(payload)
  let issues = first.error.issues

  // Снаружи внутрь: убрали лишнее у родителя — могли открыться лишние у вложенных.
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const unknown = unknownKeys(issues)
    if (unknown === null) {
      break
    }

    for (const { path, keys } of unknown) {
      drop(rest, path, keys)
    }

    const next = schema.safeParse(rest)
    if (next.success) {
      return next.data
    }
    issues = next.error.issues
    rest = structuredClone(rest)
  }

  throw first.error
}

const MAX_ROUNDS = 10

type Issue = z.core.$ZodIssue

interface UnknownKeys {
  readonly path: readonly PropertyKey[]
  readonly keys: readonly string[]
}

/** null — есть и настоящая ошибка, не только незнакомые поля. */
const unknownKeys = (
  issues: readonly Issue[],
  base: readonly PropertyKey[] = [],
): UnknownKeys[] | null => {
  const found: UnknownKeys[] = []

  for (const issue of issues) {
    const path = [...base, ...issue.path]

    if (issue.code === 'unrecognized_keys') {
      found.push({ path, keys: issue.keys })
      continue
    }

    // Выбор из нескольких видов: годится тот, которому мешают только лишние поля.
    const branch =
      issue.code === 'invalid_union'
        ? issue.errors.map((errors) => unknownKeys(errors, path)).find((keys) => keys !== null)
        : undefined

    if (branch === undefined || branch === null || branch.length === 0) {
      return null
    }
    found.push(...branch)
  }

  return found
}

const drop = (root: unknown, path: readonly PropertyKey[], keys: readonly string[]): void => {
  let at: unknown = root

  for (const step of path) {
    if (at === null || typeof at !== 'object') {
      return
    }
    at = (at as Record<PropertyKey, unknown>)[step]
  }

  if (at !== null && typeof at === 'object') {
    for (const key of keys) {
      Reflect.deleteProperty(at, key)
    }
  }
}
