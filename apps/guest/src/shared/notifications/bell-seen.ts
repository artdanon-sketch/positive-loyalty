/**
 * До какой новости гость дочитал «Уведомления» — для счётчика на колокольчике.
 *
 * ХРАНИМ `publishedAt` САМОЙ СВЕЖЕЙ ПОКАЗАННОЙ НОВОСТИ, А НЕ ЧАСЫ ТЕЛЕФОНА: обе стороны
 * сравнения — время сервера, и отстающие или спешащие часы телефона не прячут новость
 * и не держат прочитанную «свежей».
 *
 * НА ТЕЛЕФОНЕ, А НЕ НА СЕРВЕРЕ. Сервер помнит просмотр каждой новости (`NewsView`) ради
 * статистики заведения, но отдаёт ленту целиком. Другой телефон того же гостя покажет
 * счётчик заново — там он новостей и правда не видел.
 */
const KEY = 'positive.guest.bell-seen'

export function bellSeenAt(): number {
  try {
    return Number(window.localStorage.getItem(KEY) ?? 0) || 0
  } catch {
    return 0
  }
}

/** Отметить прочитанным всё, что вышло не позже самой свежей из показанных новостей. */
export function markBellSeen(items: readonly { publishedAt: string }[]): void {
  const latest = Math.max(bellSeenAt(), ...items.map((item) => Date.parse(item.publishedAt)))
  try {
    window.localStorage.setItem(KEY, String(latest))
  } catch {
    // Приватный режим: счётчик покажется ещё раз — не беда.
  }
}

/** Сколько новостей вышло позже прочитанной. */
export function freshCount(
  items: readonly { publishedAt: string }[],
  seenAt = bellSeenAt(),
): number {
  return items.filter((item) => Date.parse(item.publishedAt) > seenAt).length
}
