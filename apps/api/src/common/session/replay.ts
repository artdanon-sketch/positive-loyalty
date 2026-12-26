/**
 * Повтор уже сменённого refresh: потерянный ответ или кража. docs/05, раздел 2.
 *
 * Refresh одноразовый, но ответ с новым может не доехать: страницу перезагрузили, связь
 * моргнула, две вкладки спросили разом. Клиент честно приходит со старым — и раньше терял вход.
 *
 * Повтор прощается, только если всё сразу:
 *  — звено сменили не раньше минуты назад;
 *  — новым с тех пор никто не воспользовался (иначе оно доехало и повторяет не хозяин);
 *  — цепочка жива: выход, увольнение, смена PIN и пароля, отключение планшета её гасят.
 *
 * Невостребованное звено при этом гаснет, и живым остаётся ровно одно. Поэтому кража видна
 * как прежде: у вора и у хозяина на руках разные звенья, и первое же обновление проигравшего —
 * повтор погашенного, который гасит обоих. Минута — сколько занимает перезагрузка или
 * повтор после обрыва; дольше ждать нечего, а окно для чужого токена росло бы даром.
 */
export const REPLAY_GRACE_MS = 60_000

/** Звено погашено обычной сменой. */
export const ROTATED = 'TOKEN_ROTATED'
/** Звено не доехало до клиента, вместо него выдано другое. Повтор такого — всегда кража. */
export const SUPERSEDED = 'TOKEN_SUPERSEDED'

export interface UsedLink {
  readonly id: string
  readonly usedAt: Date | null
  readonly revokedReason: string | null
}

/** Что нужно от таблицы звеньев; `S` — чья цепочка: вместе с ней запрос идёт по индексу. */
interface LinkTable<S> {
  count(args: { where: S & { id: { not: string }; usedAt: { gte: Date } } }): Promise<number>
  findFirst(args: {
    where: S & { revokedAt: null }
    select: { id: true }
  }): Promise<{ id: string } | null>
}

/**
 * Живое звено, которое можно заменить в ответ на повтор, или `null` — это кража.
 * Вызывать под блокировкой хозяина цепочки: иначе два повтора разом заменят одно звено.
 */
export const undeliveredLink = async <S extends { familyId: string }>(
  table: LinkTable<S>,
  chain: S,
  link: UsedLink,
  now: Date,
): Promise<{ id: string } | null> => {
  if (
    link.revokedReason !== ROTATED ||
    link.usedAt === null ||
    now.getTime() - link.usedAt.getTime() > REPLAY_GRACE_MS
  ) {
    return null
  }

  const usedLater = await table.count({
    where: { ...chain, id: { not: link.id }, usedAt: { gte: link.usedAt } },
  })

  return usedLater > 0
    ? null
    : table.findFirst({ where: { ...chain, revokedAt: null }, select: { id: true } })
}
